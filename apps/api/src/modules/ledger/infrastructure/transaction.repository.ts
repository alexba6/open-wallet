import { Injectable } from '@nestjs/common';
import type { TransactionFilters, TransactionSortField } from '@open-wallet/contracts';
import { Prisma } from '@open-wallet/db';
import type { LedgerEntryDraft } from '@open-wallet/domain';
import { fromIsoDate, toCents, toIsoDate } from '../../../shared/mapping/cents.js';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { PersistedTransaction } from '../application/ports.js';

export interface TransactionHeader {
  kind: string;
  status: string;
  source: string;
  bookedAt: string;
  occurredAt?: string | null;
  description: string;
  note?: string | null;
  amountCents: number;
  currency: string;
  merchantId?: string | null;
  paymentMethodId?: string | null;
}

const ENTRY_INCLUDE = {
  entries: {
    orderBy: { position: 'asc' },
    include: { account: { select: { id: true, name: true, kind: true, path: true, color: true } } },
  },
} as const;

/**
 * The exact shape Prisma returns for this query.
 *
 * Copying it by hand would widen enums to `string` and force conversions on every field
 * — only to drift from the schema eventually.
 */
type TransactionRow = Prisma.TransactionGetPayload<{
  include: {
    entries: {
      include: {
        account: { select: { id: true; name: true; kind: true; path: true; color: true } };
      };
    };
  };
}>;

/**
 * `value` is always a string — the text form of the sorted field (ISO date, number of
 * cents, or the description itself) — so that the encoding stays the same whatever
 * `sortBy` is. `cursorBoundary` converts it back to the right type when building the
 * `WHERE` clause.
 */
interface Cursor {
  sortBy: TransactionSortField;
  value: string;
  id: string;
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/**
 * An unreadable cursor, or one for another sort order, is ignored: first page, not a
 * 500.
 */
function decodeCursor(raw: string): Cursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'sortBy' in parsed &&
      'value' in parsed &&
      'id' in parsed &&
      typeof parsed.sortBy === 'string' &&
      typeof parsed.value === 'string' &&
      typeof parsed.id === 'string'
    ) {
      return parsed as Cursor;
    }
    return null;
  } catch {
    return null;
  }
}

@Injectable()
export class TransactionRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Writes a transaction and its entries in the same SQL transaction.
   *
   * Essential: the balance constraint is deferred to commit, so inserting the entries
   * outside a transaction would fail on the very first one.
   */
  async create(
    header: TransactionHeader,
    entries: readonly LedgerEntryDraft[],
    userId: string,
  ): Promise<PersistedTransaction> {
    const tenantId = this.prisma.tenantId;
    const bookedAt = fromIsoDate(header.bookedAt);

    const id = await this.prisma.client.$transaction(async (tx) => {
      const created = await tx.transaction.create({
        data: {
          tenantId,
          kind: header.kind as Prisma.TransactionCreateInput['kind'],
          status: header.status as Prisma.TransactionCreateInput['status'],
          source: header.source as Prisma.TransactionCreateInput['source'],
          bookedAt,
          occurredAt: header.occurredAt ? fromIsoDate(header.occurredAt) : null,
          description: header.description,
          note: header.note ?? null,
          amountCents: BigInt(header.amountCents),
          currency: header.currency,
          merchantId: header.merchantId ?? null,
          paymentMethodId: header.paymentMethodId ?? null,
          createdById: userId,
          updatedById: userId,
        },
        select: { id: true },
      });

      await tx.ledgerEntry.createMany({
        data: entries.map((entry) => ({
          tenantId,
          transactionId: created.id,
          accountId: entry.accountId,
          amountCents: BigInt(entry.amountCents),
          currency: header.currency,
          bookedAt,
          memo: entry.memo ?? null,
          position: entry.position,
        })),
      });

      return created.id;
    });

    return this.findByIdOrThrow(id);
  }

  /** Replaces all of a transaction's entries in one go. */
  async replaceEntries(
    transactionId: string,
    entries: readonly LedgerEntryDraft[],
    amountCents: number,
    currency: string,
    userId: string,
  ): Promise<void> {
    const tenantId = this.prisma.tenantId;
    const current = await this.prisma.client.transaction.findFirstOrThrow({
      where: { id: transactionId },
      select: { bookedAt: true },
    });

    await this.prisma.client.$transaction(async (tx) => {
      await tx.ledgerEntry.deleteMany({ where: { transactionId } });
      await tx.ledgerEntry.createMany({
        data: entries.map((entry) => ({
          tenantId,
          transactionId,
          accountId: entry.accountId,
          amountCents: BigInt(entry.amountCents),
          currency,
          bookedAt: current.bookedAt,
          memo: entry.memo ?? null,
          position: entry.position,
        })),
      });
      await tx.transaction.update({
        where: { id: transactionId },
        data: { amountCents: BigInt(amountCents), updatedById: userId },
      });
    });
  }

  async updateHeader(
    id: string,
    data: Record<string, unknown>,
    userId: string,
  ): Promise<PersistedTransaction> {
    await this.prisma.client.transaction.update({
      where: { id },
      data: { ...data, updatedById: userId },
    });

    return this.findByIdOrThrow(id);
  }

  /**
   * Archives the transaction and physically deletes its entries.
   *
   * The transaction is what gets archived, not its accounting impact: keeping the
   * entries of a deleted transaction would skew every balance.
   */
  async softDelete(id: string, userId: string): Promise<void> {
    await this.prisma.client.$transaction(async (tx) => {
      await tx.ledgerEntry.deleteMany({ where: { transactionId: id } });
      await tx.transaction.update({
        where: { id },
        data: { deletedAt: new Date(), updatedById: userId },
      });
    });
  }

  async findById(id: string): Promise<PersistedTransaction | null> {
    const found = await this.prisma.client.transaction.findFirst({
      where: { id },
      include: ENTRY_INCLUDE,
    });

    return found ? this.toDto(found) : null;
  }

  async findByIdOrThrow(id: string): Promise<PersistedTransaction> {
    const found = await this.findById(id);
    if (!found) {
      throw new Error(`Transaction ${id} not found after being written.`);
    }
    return found;
  }

  /**
   * Cursor pagination, never offset.
   *
   * On a list sorted by date, an `offset` produces duplicates as soon as a transaction
   * is inserted while scrolling — precisely what happens when recording expenses while
   * browsing the list.
   */
  async list(filters: TransactionFilters): Promise<{
    items: PersistedTransaction[];
    nextCursor: string | null;
    totalCount: number;
  }> {
    // Filters only, without the cursor: this is the count that gives a stable number of
    // pages from one page to the next, not "what is left".
    const where = await this.buildWhere(filters);
    const sortBy = filters.sortBy;
    const descending = filters.order === 'desc';
    // A cursor from another sort order makes no sense here: ignore it rather than
    // paginate wrongly — the screen restarts from the first page, not from a 500.
    const cursor = filters.cursor ? decodeCursor(filters.cursor) : null;

    let pagedWhere = where;
    if (cursor && cursor.sortBy === sortBy) {
      const comparator = descending ? 'lt' : 'gt';
      const boundary = this.cursorBoundary(sortBy, cursor.value);
      pagedWhere = {
        ...where,
        AND: [
          ...((where.AND as Prisma.TransactionWhereInput[] | undefined) ?? []),
          {
            OR: [
              { [sortBy]: { [comparator]: boundary } },
              { [sortBy]: boundary, id: { [comparator]: cursor.id } },
            ],
          } as Prisma.TransactionWhereInput,
        ],
      };
    }

    const [rows, totalCount] = await Promise.all([
      this.prisma.client.transaction.findMany({
        where: pagedWhere,
        include: ENTRY_INCLUDE,
        orderBy: [
          { [sortBy]: filters.order },
          { id: filters.order },
        ] as Prisma.TransactionOrderByWithRelationInput[],
        take: filters.limit + 1,
      }),
      this.prisma.client.transaction.count({ where }),
    ]);

    const hasMore = rows.length > filters.limit;
    const page = hasMore ? rows.slice(0, filters.limit) : rows;
    const last = page.at(-1);

    return {
      items: page.map((row) => this.toDto(row)),
      nextCursor:
        hasMore && last
          ? encodeCursor({ sortBy, value: this.cursorValue(sortBy, last), id: last.id })
          : null,
      totalCount,
    };
  }

  /** Converts the cursor's text value back to the type Prisma expects. */
  private cursorBoundary(sortBy: TransactionSortField, value: string): Date | bigint | string {
    switch (sortBy) {
      case 'bookedAt':
        return fromIsoDate(value);
      case 'amountCents':
        return BigInt(value);
      case 'description':
        return value;
    }
  }

  /** The reverse: the sorted value of the last row, turned into text for the cursor. */
  private cursorValue(sortBy: TransactionSortField, row: TransactionRow): string {
    switch (sortBy) {
      case 'bookedAt':
        return toIsoDate(row.bookedAt);
      case 'amountCents':
        return row.amountCents.toString();
      case 'description':
        return row.description;
    }
  }

  private async buildWhere(filters: TransactionFilters): Promise<Prisma.TransactionWhereInput> {
    const where: Prisma.TransactionWhereInput = {
      status: { in: filters.statuses as Prisma.TransactionWhereInput['status'] as never },
    };

    if (filters.from || filters.to) {
      where.bookedAt = {
        ...(filters.from ? { gte: fromIsoDate(filters.from) } : {}),
        ...(filters.to ? { lte: fromIsoDate(filters.to) } : {}),
      };
    }

    if (filters.kinds?.length) {
      where.kind = { in: filters.kinds as never };
    }
    if (filters.merchantIds?.length) {
      where.merchantId = { in: filters.merchantIds };
    }
    if (filters.paymentMethodIds?.length) {
      where.paymentMethodId = { in: filters.paymentMethodIds };
    }
    if (filters.tagIds?.length) {
      where.tags = { some: { tagId: { in: filters.tagIds } } };
    }
    if (filters.search) {
      where.description = { contains: filters.search, mode: 'insensitive' };
    }
    if (filters.amountMin !== undefined || filters.amountMax !== undefined) {
      where.amountCents = {
        ...(filters.amountMin !== undefined ? { gte: BigInt(filters.amountMin) } : {}),
        ...(filters.amountMax !== undefined ? { lte: BigInt(filters.amountMax) } : {}),
      };
    }

    const entryFilters: Prisma.LedgerEntryWhereInput[] = [];

    if (filters.accountIds?.length) {
      entryFilters.push({ accountId: { in: filters.accountIds } });
    }

    if (filters.categoryIds?.length) {
      entryFilters.push(await this.categoryFilter(filters.categoryIds, filters.includeDescendants));
    }

    if (entryFilters.length > 0) {
      where.AND = entryFilters.map((entry) => ({ entries: { some: entry } }));
    }

    return where;
  }

  /**
   * Filter by category, subtree included.
   *
   * The materialized path avoids a recursive query: "everything under Food" becomes an
   * indexed prefix.
   */
  private async categoryFilter(
    categoryIds: string[],
    includeDescendants: boolean,
  ): Promise<Prisma.LedgerEntryWhereInput> {
    if (!includeDescendants) {
      return { accountId: { in: categoryIds } };
    }

    const categories = await this.prisma.client.account.findMany({
      where: { id: { in: categoryIds } },
      select: { path: true },
    });

    if (categories.length === 0) {
      return { accountId: { in: categoryIds } };
    }

    return {
      OR: categories.map((category) => ({ account: { path: { startsWith: category.path } } })),
    };
  }

  private toDto(row: TransactionRow): PersistedTransaction {
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      source: row.source,
      bookedAt: toIsoDate(row.bookedAt),
      occurredAt: row.occurredAt ? toIsoDate(row.occurredAt) : null,
      description: row.description,
      note: row.note,
      amountCents: toCents(row.amountCents),
      currency: row.currency,
      merchantId: row.merchantId,
      paymentMethodId: row.paymentMethodId,
      entries: row.entries.map((entry) => ({
        id: entry.id,
        accountId: entry.accountId,
        amountCents: toCents(entry.amountCents),
        memo: entry.memo,
        position: entry.position,
        account: entry.account ?? undefined,
      })),
    };
  }
}
