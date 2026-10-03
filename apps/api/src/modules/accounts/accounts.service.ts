import { Injectable } from '@nestjs/common';
import type {
  Account as AccountDto,
  AccountKind,
  AccountNode,
  AccountWithBalance,
  CreateAccount,
  UpdateAccount,
} from '@open-wallet/contracts';
import { buildOpeningBalance } from '@open-wallet/domain';
import { z } from 'zod';
import { fromIsoDate, toCents, toIsoDate } from '../../shared/mapping/cents.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { SnapshotsService } from '../../shared/snapshots/snapshots.service.js';

type CreateInput = z.infer<typeof CreateAccount>;
type UpdateInput = z.infer<typeof UpdateAccount> & { id: string };

/** Statuses that count towards balances. An OCR draft is not one of them. */
const COUNTED_STATUSES = ['POSTED', 'PENDING'] as const;

/** Path root for each kind of account. */
const ROOT_SEGMENT: Record<AccountKind, string> = {
  ASSET: 'asset',
  LIABILITY: 'liability',
  INCOME: 'income',
  EXPENSE: 'expense',
  EQUITY: 'equity',
};

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: SnapshotsService,
  ) {}

  // ── Lecture ──────────────────────────────────────────────────────────────

  async list(input: {
    kind?: AccountKind[];
    includeArchived: boolean;
    withBalance: boolean;
    asOf?: string;
  }): Promise<AccountWithBalance[]> {
    const accounts = await this.prisma.client.account.findMany({
      where: {
        ...(input.kind ? { kind: { in: input.kind } } : {}),
        ...(input.includeArchived ? {} : { isArchived: false }),
      },
      orderBy: [{ kind: 'asc' }, { position: 'asc' }, { name: 'asc' }],
    });

    const balances = input.withBalance
      ? await this.balancesByAccount(input.asOf)
      : new Map<string, number>();

    return accounts.map((account) => ({
      ...this.toDto(account),
      balanceCents: balances.get(account.id) ?? 0,
    }));
  }

  async get(id: string): Promise<AccountWithBalance> {
    const account = await this.prisma.client.account.findFirst({ where: { id } });

    if (!account) {
      throw LedgerErrors.notFound(`Account ${id} not found`);
    }

    const balances = await this.balancesByAccount(undefined, [id]);
    return { ...this.toDto(account), balanceCents: balances.get(id) ?? 0 };
  }

  /** Categories returned as a tree: two screens, a single table. */
  async categoryTree(includeArchived: boolean): Promise<AccountNode[]> {
    const accounts = await this.prisma.client.account.findMany({
      where: {
        kind: { in: ['EXPENSE', 'INCOME'] },
        ...(includeArchived ? {} : { isArchived: false }),
      },
      orderBy: [{ path: 'asc' }],
    });

    const nodes = new Map<string, AccountNode>();
    for (const account of accounts) {
      nodes.set(account.id, { ...this.toDto(account), children: [] });
    }

    const roots: AccountNode[] = [];
    for (const account of accounts) {
      const node = nodes.get(account.id);
      if (!node) {
        continue;
      }
      const parent = account.parentId ? nodes.get(account.parentId) : undefined;
      if (parent) {
        parent.children.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  }

  /**
   * Balances derived from entries — never stored.
   *
   * The ledger is the source of truth, everything else is a recomputable cache.
   */
  private async balancesByAccount(
    asOf?: string,
    accountIds?: string[],
  ): Promise<Map<string, number>> {
    const rows = await this.prisma.client.ledgerEntry.groupBy({
      by: ['accountId'],
      where: {
        ...(accountIds ? { accountId: { in: accountIds } } : {}),
        ...(asOf ? { bookedAt: { lte: fromIsoDate(asOf) } } : {}),
        transaction: { status: { in: [...COUNTED_STATUSES] }, deletedAt: null },
      },
      _sum: { amountCents: true },
    });

    return new Map(rows.map((row) => [row.accountId, toCents(row._sum.amountCents)]));
  }

  // ── Writes ────────────────────────────────────────────────────────────────

  async create(input: CreateInput, userId: string): Promise<AccountDto> {
    const parent = input.parentId
      ? await this.prisma.client.account.findFirst({ where: { id: input.parentId } })
      : null;

    if (input.parentId && !parent) {
      throw LedgerErrors.notFound(`Parent ${input.parentId} not found`);
    }

    if (parent && parent.kind !== input.kind) {
      throw LedgerErrors.conflict(
        `An account of kind ${input.kind} cannot be placed under an account of kind ${parent.kind}.`,
      );
    }

    const segment = input.slug ?? slugify(input.name);
    if (!segment) {
      throw LedgerErrors.conflict('The name does not yield a readable identifier.');
    }

    const slug = parent ? `${parent.slug}.${segment}` : `${ROOT_SEGMENT[input.kind]}.${segment}`;
    const path = parent ? `${parent.path}/${segment}` : `${ROOT_SEGMENT[input.kind]}/${segment}`;

    const clash = await this.prisma.client.account.findFirst({ where: { slug } });
    if (clash) {
      throw LedgerErrors.conflict(`Account "${slug}" already exists.`);
    }

    const account = await this.prisma.client.account.create({
      data: {
        tenantId: this.prisma.tenantId,
        kind: input.kind,
        name: input.name,
        slug,
        path,
        parentId: parent?.id ?? null,
        subtype: input.subtype ?? null,
        currency: input.currency,
        icon: input.icon ?? null,
        // A subcategory without a colour takes its parent's: that keeps the tree
        // readable at a glance without asking anything of someone simply adding
        // "Canteen" under "Food".
        color: input.color ?? parent?.color ?? null,
        institution: input.institution ?? null,
        ibanLast4: input.ibanLast4 ?? null,
        excludeFromNetWorth: input.excludeFromNetWorth,
      },
    });

    if (input.openingBalanceCents !== undefined && input.openingBalanceCents !== 0) {
      await this.createOpeningBalance(account, input, userId);
      await this.snapshots.rebuild();
    }

    return this.toDto(account);
  }

  /**
   * Backs the initial balance with the "Opening balance" equity account.
   *
   * Without this counterpart, the amount would be either an entry with no twin — which
   * the database refuses — or a fictitious income that would permanently skew income
   * analysis.
   */
  private async createOpeningBalance(
    account: { id: string; kind: string; currency: string },
    input: CreateInput,
    userId: string,
  ): Promise<void> {
    const equity = await this.prisma.client.account.findFirst({
      where: { slug: 'equity.opening' },
    });

    if (!equity) {
      throw LedgerErrors.conflict(
        'The "Opening balance" account is missing: the chart of accounts has not been seeded.',
      );
    }

    const built = buildOpeningBalance({
      account: { id: account.id, kind: account.kind as 'ASSET' | 'LIABILITY' },
      equityAccount: { id: equity.id, kind: 'EQUITY' },
      amountCents: input.openingBalanceCents ?? 0,
    });

    const bookedAt = fromIsoDate(input.openingBalanceDate ?? toIsoDate(new Date()));

    // Transaction and entries in the same SQL transaction: since the balance constraint
    // is deferred, it is only checked at commit — which is what allows the first entry
    // of a pair to be inserted.
    await this.prisma.client.$transaction(async (tx) => {
      const created = await tx.transaction.create({
        data: {
          tenantId: this.prisma.tenantId,
          kind: 'OPENING_BALANCE',
          status: 'POSTED',
          source: 'MANUAL',
          bookedAt,
          description: 'Opening balance',
          amountCents: BigInt(built.amountCents),
          currency: account.currency,
          createdById: userId,
        },
      });

      await tx.ledgerEntry.createMany({
        data: built.entries.map((entry) => ({
          tenantId: this.prisma.tenantId,
          transactionId: created.id,
          accountId: entry.accountId,
          amountCents: BigInt(entry.amountCents),
          currency: account.currency,
          bookedAt,
          position: entry.position,
        })),
      });
    });
  }

  async update(input: UpdateInput): Promise<AccountDto> {
    const account = await this.prisma.client.account.findFirst({ where: { id: input.id } });

    if (!account) {
      throw LedgerErrors.notFound(`Account ${input.id} not found`);
    }

    if (account.isSystem && input.parentId !== undefined) {
      throw LedgerErrors.conflict('A system account cannot be moved.');
    }

    const { id, parentId, ...rest } = input;
    const moved = parentId !== undefined && parentId !== account.parentId;

    const updated = await this.prisma.client.account.update({
      where: { id },
      data: { ...rest, ...(parentId !== undefined ? { parentId } : {}) },
    });

    if (moved) {
      await this.rewriteSubtree(updated.id);
    }

    const fresh = await this.prisma.client.account.findFirstOrThrow({ where: { id } });
    return this.toDto(fresh);
  }

  /**
   * Recomputes the slug and path of a subtree after a move.
   *
   * The materialized path is what makes "everything under Food" instant; it must
   * therefore be exact, otherwise transactions would silently vanish from filters.
   */
  private async rewriteSubtree(rootId: string): Promise<void> {
    const root = await this.prisma.client.account.findFirstOrThrow({ where: { id: rootId } });
    const parent = root.parentId
      ? await this.prisma.client.account.findFirst({ where: { id: root.parentId } })
      : null;

    const segment = root.slug.split('.').pop() ?? root.slug;
    const slug = parent ? `${parent.slug}.${segment}` : `${ROOT_SEGMENT[root.kind]}.${segment}`;
    const path = parent ? `${parent.path}/${segment}` : `${ROOT_SEGMENT[root.kind]}/${segment}`;

    await this.prisma.client.account.update({ where: { id: rootId }, data: { slug, path } });

    const children = await this.prisma.client.account.findMany({ where: { parentId: rootId } });
    for (const child of children) {
      await this.rewriteSubtree(child.id);
    }
  }

  async archive(id: string, archived: boolean): Promise<AccountDto> {
    const account = await this.prisma.client.account.findFirst({ where: { id } });

    if (!account) {
      throw LedgerErrors.notFound(`Account ${id} not found`);
    }

    if (account.isSystem) {
      throw LedgerErrors.conflict('A system account can be neither archived nor deleted.');
    }

    const updated = await this.prisma.client.account.update({
      where: { id },
      data: { isArchived: archived },
    });

    return this.toDto(updated);
  }

  private toDto(account: {
    id: string;
    parentId: string | null;
    kind: string;
    subtype: string | null;
    name: string;
    slug: string;
    path: string;
    currency: string;
    isSystem: boolean;
    isArchived: boolean;
    excludeFromNetWorth: boolean;
    icon: string | null;
    color: string | null;
    institution: string | null;
    ibanLast4: string | null;
    position: number;
  }): AccountDto {
    return {
      id: account.id,
      parentId: account.parentId,
      kind: account.kind as AccountDto['kind'],
      subtype: account.subtype as AccountDto['subtype'],
      name: account.name,
      slug: account.slug,
      path: account.path,
      currency: account.currency,
      isSystem: account.isSystem,
      isArchived: account.isArchived,
      excludeFromNetWorth: account.excludeFromNetWorth,
      icon: account.icon,
      color: account.color,
      institution: account.institution,
      ibanLast4: account.ibanLast4,
      position: account.position,
    };
  }
}
