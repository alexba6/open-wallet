import { Injectable } from '@nestjs/common';
import type { Reconciliation as ReconciliationDto } from '@open-wallet/contracts';
import { buildReconciliationAdjustment, LedgerError } from '@open-wallet/domain';
import { fromIsoDate, toCents, toIsoDate } from '../../shared/mapping/cents.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { SnapshotsService } from '../../shared/snapshots/snapshots.service.js';

const COUNTED_STATUSES = ['POSTED', 'PENDING'] as const;

interface ReconciliationRow {
  id: string;
  accountId: string;
  statementDate: Date;
  statementBalanceCents: bigint;
  computedBalanceCents: bigint;
  differenceCents: bigint;
  status: string;
  adjustmentTransactionId: string | null;
  createdAt: Date;
  closedAt: Date | null;
}

/**
 * Checks a bank statement against the ledger.
 *
 * Without this screen, the computed net worth is only a claim: reconciliation turns it
 * into a fact verified against an external source.
 */
@Injectable()
export class ReconciliationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: SnapshotsService,
  ) {}

  async list(accountId: string): Promise<ReconciliationDto[]> {
    const rows = await this.prisma.client.reconciliation.findMany({
      where: { accountId },
      orderBy: { statementDate: 'desc' },
    });

    return rows.map((row) => this.toDto(row));
  }

  async create(input: {
    accountId: string;
    statementDate: string;
    statementBalanceCents: number;
  }): Promise<ReconciliationDto> {
    const account = await this.prisma.client.account.findFirst({
      where: { id: input.accountId },
    });
    if (!account) {
      throw LedgerErrors.notFound(`Account ${input.accountId} not found`);
    }
    if (account.kind !== 'ASSET' && account.kind !== 'LIABILITY') {
      throw LedgerErrors.conflict('Only a real account can be reconciled.');
    }

    const statementDate = fromIsoDate(input.statementDate);

    const existing = await this.prisma.client.reconciliation.findFirst({
      where: { accountId: input.accountId, statementDate },
    });
    if (existing && existing.status !== 'OPEN') {
      throw LedgerErrors.conflict(
        `The reconciliation of ${input.statementDate} is already closed (${existing.status}).`,
      );
    }

    const sum = await this.prisma.client.ledgerEntry.aggregate({
      where: {
        accountId: input.accountId,
        bookedAt: { lte: statementDate },
        transaction: { status: { in: [...COUNTED_STATUSES] }, deletedAt: null },
      },
      _sum: { amountCents: true },
    });
    const computedBalanceCents = toCents(sum._sum.amountCents);
    const differenceCents = input.statementBalanceCents - computedBalanceCents;
    const status: 'BALANCED' | 'OPEN' = differenceCents === 0 ? 'BALANCED' : 'OPEN';
    const closedAt = status === 'BALANCED' ? new Date() : null;

    const data = {
      tenantId: this.prisma.tenantId,
      accountId: input.accountId,
      statementDate,
      statementBalanceCents: BigInt(input.statementBalanceCents),
      computedBalanceCents: BigInt(computedBalanceCents),
      differenceCents: BigInt(differenceCents),
      status,
      closedAt,
    };

    const row = existing
      ? await this.prisma.client.reconciliation.update({ where: { id: existing.id }, data })
      : await this.prisma.client.reconciliation.create({ data });

    return this.toDto(row);
  }

  async adjust(id: string): Promise<ReconciliationDto> {
    const reconciliation = await this.prisma.client.reconciliation.findFirst({ where: { id } });
    if (!reconciliation) {
      throw LedgerErrors.notFound(`Reconciliation ${id} not found`);
    }
    if (reconciliation.status !== 'OPEN') {
      throw LedgerErrors.conflict(
        `This reconciliation is ${reconciliation.status}, nothing to adjust.`,
      );
    }

    const [account, rounding] = await Promise.all([
      this.prisma.client.account.findFirst({ where: { id: reconciliation.accountId } }),
      this.prisma.client.account.findFirst({ where: { slug: 'equity.rounding' } }),
    ]);
    if (!account) {
      throw LedgerErrors.notFound(`Account ${reconciliation.accountId} not found`);
    }
    if (!rounding) {
      throw LedgerErrors.conflict(
        'The "Reconciliation difference" account is missing: the chart of accounts has not been seeded.',
      );
    }

    let built: ReturnType<typeof buildReconciliationAdjustment>;
    try {
      built = buildReconciliationAdjustment({
        account: { id: account.id, kind: account.kind },
        roundingAccount: { id: rounding.id, kind: 'EQUITY' },
        differenceCents: toCents(reconciliation.differenceCents),
      });
    } catch (error) {
      if (error instanceof LedgerError) {
        throw LedgerErrors.unprocessable(error.message);
      }
      throw error;
    }

    const bookedAt = reconciliation.statementDate;

    // Transaction and entries in the same commit: since the balance constraint is
    // deferred, it is only checked at the end — which is what allows an entry to be
    // inserted before its counterpart.
    const [updated] = await this.prisma.client.$transaction(async (tx) => {
      const transaction = await tx.transaction.create({
        data: {
          tenantId: this.prisma.tenantId,
          kind: 'ADJUSTMENT',
          status: 'POSTED',
          source: 'RECONCILIATION',
          bookedAt,
          description: `Reconciliation difference — ${account.name}`,
          amountCents: BigInt(built.amountCents),
          currency: account.currency,
        },
      });

      await tx.ledgerEntry.createMany({
        data: built.entries.map((entry) => ({
          tenantId: this.prisma.tenantId,
          transactionId: transaction.id,
          accountId: entry.accountId,
          amountCents: BigInt(entry.amountCents),
          currency: account.currency,
          bookedAt,
          position: entry.position,
        })),
      });

      const row = await tx.reconciliation.update({
        where: { id },
        data: { status: 'ADJUSTED', adjustmentTransactionId: transaction.id, closedAt: new Date() },
      });

      return [row];
    });

    await this.snapshots.rebuild();
    return this.toDto(updated);
  }

  private toDto(row: ReconciliationRow): ReconciliationDto {
    return {
      id: row.id,
      accountId: row.accountId,
      statementDate: toIsoDate(row.statementDate),
      statementBalanceCents: toCents(row.statementBalanceCents),
      computedBalanceCents: toCents(row.computedBalanceCents),
      differenceCents: toCents(row.differenceCents),
      status: row.status as ReconciliationDto['status'],
      adjustmentTransactionId: row.adjustmentTransactionId,
      createdAt: row.createdAt.toISOString(),
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    };
  }
}
