import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateTransaction,
  CreateTransfer,
  TransactionDetail,
  TransactionFilters,
  TransactionPage,
  UpdateTransaction,
} from '@open-wallet/contracts';
import {
  type AccountRef,
  buildSimpleTransaction,
  buildTransfer,
  LedgerError,
} from '@open-wallet/domain';
import type { z } from 'zod';
import { LedgerErrors } from '../../../shared/orpc/errors.js';
import { SnapshotsService } from '../../../shared/snapshots/snapshots.service.js';
import { PriceObservationsService } from '../../products/price-observations.service.js';
import { TransactionRepository } from '../infrastructure/transaction.repository.js';
import { ACCOUNT_LOOKUP, type AccountLookupPort, type PersistedTransaction } from './ports.js';

type CreateInput = z.infer<typeof CreateTransaction>;
type UpdateInput = z.infer<typeof UpdateTransaction> & { id: string };
type TransferInput = z.infer<typeof CreateTransfer>;

/**
 * Ledger use cases.
 *
 * Never builds entries itself: the domain does, and the database refuses whatever would
 * still be unbalanced. This layer orchestrates — resolving accounts, translating
 * errors, persisting.
 */
@Injectable()
export class LedgerService {
  constructor(
    @Inject(ACCOUNT_LOOKUP) private readonly accounts: AccountLookupPort,
    private readonly repository: TransactionRepository,
    private readonly snapshots: SnapshotsService,
    private readonly priceObservations: PriceObservationsService,
  ) {}

  async list(filters: TransactionFilters): Promise<TransactionPage> {
    const page = await this.repository.list(filters);
    return { items: page.items, nextCursor: page.nextCursor, totalCount: page.totalCount };
  }

  async get(id: string): Promise<TransactionDetail> {
    const found = await this.repository.findById(id);

    if (!found) {
      throw LedgerErrors.notFound(`Transaction ${id} not found`);
    }

    return found;
  }

  async create(input: CreateInput, userId: string): Promise<TransactionDetail> {
    const refs = await this.resolve([input.accountId, ...input.lines.map((l) => l.categoryId)]);

    const built = this.build(() =>
      buildSimpleTransaction({
        kind: input.kind,
        account: refs(input.accountId),
        lines: input.lines.map((line) => ({
          category: refs(line.categoryId),
          amountCents: line.amountCents,
          memo: line.memo,
        })),
      }),
    );

    const created = await this.repository.create(
      {
        kind: built.kind,
        status: input.status,
        source: 'MANUAL',
        bookedAt: input.bookedAt,
        occurredAt: input.occurredAt,
        description: input.description,
        note: input.note,
        amountCents: built.amountCents,
        currency: 'EUR',
        merchantId: input.merchantId,
        paymentMethodId: input.paymentMethodId,
      },
      built.entries,
      userId,
    );

    await this.snapshots.rebuild();
    return created;
  }

  async transfer(input: TransferInput, userId: string): Promise<TransactionDetail> {
    const refs = await this.resolve([input.fromAccountId, input.toAccountId]);

    const built = this.build(() =>
      buildTransfer({
        from: refs(input.fromAccountId),
        to: refs(input.toAccountId),
        amountCents: input.amountCents,
      }),
    );

    const created = await this.repository.create(
      {
        kind: built.kind,
        status: input.status,
        source: 'MANUAL',
        bookedAt: input.bookedAt,
        description: input.description,
        note: input.note,
        amountCents: built.amountCents,
        currency: 'EUR',
      },
      built.entries,
      userId,
    );

    await this.snapshots.rebuild();
    return created;
  }

  async update(input: UpdateInput, userId: string): Promise<TransactionDetail> {
    const existing = await this.repository.findById(input.id);

    if (!existing) {
      throw LedgerErrors.notFound(`Transaction ${input.id} not found`);
    }

    const { id, lines, accountId, fromAccountId, toAccountId, amountCents, ...header } = input;

    const data: Record<string, unknown> = {};
    if (header.bookedAt !== undefined) {
      data.bookedAt = new Date(`${header.bookedAt}T00:00:00.000Z`);
    }
    if (header.occurredAt !== undefined) {
      data.occurredAt = header.occurredAt ? new Date(`${header.occurredAt}T00:00:00.000Z`) : null;
    }
    for (const key of ['description', 'note', 'status', 'merchantId', 'paymentMethodId'] as const) {
      if (header[key] !== undefined) {
        data[key] = header[key];
      }
    }

    await this.repository.updateHeader(id, data, userId);

    if (lines) {
      if (existing.kind === 'TRANSFER') {
        throw LedgerErrors.unprocessable(
          'A transfer is edited through its accounts, not through category lines.',
        );
      }

      const counterpart = accountId ?? this.counterpartOf(existing);
      const refs = await this.resolve([counterpart, ...lines.map((line) => line.categoryId)]);

      const built = this.build(() =>
        buildSimpleTransaction({
          kind: existing.kind === 'INCOME' ? 'INCOME' : 'EXPENSE',
          account: refs(counterpart),
          lines: lines.map((line) => ({
            category: refs(line.categoryId),
            amountCents: line.amountCents,
            memo: line.memo,
          })),
        }),
      );

      await this.repository.replaceEntries(
        id,
        built.entries,
        built.amountCents,
        existing.currency,
        userId,
      );
    }

    if (
      existing.kind === 'TRANSFER' &&
      (fromAccountId || toAccountId || amountCents !== undefined)
    ) {
      await this.replaceTransfer(existing, { fromAccountId, toAccountId, amountCents }, userId);
    }

    // Date, merchant or status: they date and count the observed prices.
    await this.priceObservations.syncTransaction(id);
    await this.snapshots.rebuild();
    return this.get(id);
  }

  /**
   * Rebuilds an edited transfer — same path as its creation, never an entry touched up
   * by hand.
   *
   * Position 0 always targets the destination account, position 1 the source: this is
   * the order `buildTransfer` produces, hence the one in which existing entries are
   * read.
   */
  private async replaceTransfer(
    existing: PersistedTransaction,
    changes: { fromAccountId?: string; toAccountId?: string; amountCents?: number },
    userId: string,
  ): Promise<void> {
    const currentTo = existing.entries.find((entry) => entry.position === 0)?.accountId;
    const currentFrom = existing.entries.find((entry) => entry.position === 1)?.accountId;

    if (!currentTo || !currentFrom) {
      throw LedgerErrors.unprocessable('Transfer not found in its own entries.');
    }

    const from = changes.fromAccountId ?? currentFrom;
    const to = changes.toAccountId ?? currentTo;
    const amount = changes.amountCents ?? existing.amountCents;

    const refs = await this.resolve([from, to]);
    const built = this.build(() =>
      buildTransfer({ from: refs(from), to: refs(to), amountCents: amount }),
    );

    await this.repository.replaceEntries(
      existing.id,
      built.entries,
      built.amountCents,
      existing.currency,
      userId,
    );
  }

  async remove(id: string, userId: string): Promise<{ id: string }> {
    const existing = await this.repository.findById(id);

    if (!existing) {
      throw LedgerErrors.notFound(`Transaction ${id} not found`);
    }

    await this.repository.softDelete(id, userId);
    // Like its entries: a deleted purchase must no longer weigh on prices.
    await this.priceObservations.syncTransaction(id);
    await this.snapshots.rebuild();
    return { id };
  }

  /** The real account of a transaction: the only entry that does not target a category. */
  private counterpartOf(transaction: PersistedTransaction): string {
    const real = transaction.entries.find(
      (entry) => entry.account?.kind === 'ASSET' || entry.account?.kind === 'LIABILITY',
    );

    if (!real) {
      throw LedgerErrors.unprocessable('This transaction has no identifiable real account.');
    }

    return real.accountId;
  }

  private async resolve(ids: readonly string[]): Promise<(id: string) => AccountRef> {
    const found = await this.accounts.findRefs(ids);

    return (id: string) => {
      const ref = found.get(id);
      if (!ref) {
        throw LedgerErrors.notFound(`Account ${id} not found in this household.`);
      }
      return ref;
    };
  }

  /**
   * Translates a domain rule violation into an explicit 422.
   *
   * Without this, the PostgreSQL trigger would end up rejecting it — but as a 500, and
   * several layers too late to tell the user what is wrong.
   */
  private build<T>(builder: () => T): T {
    try {
      return builder();
    } catch (error) {
      if (error instanceof LedgerError) {
        throw LedgerErrors.unprocessable(error.message);
      }
      throw error;
    }
  }
}
