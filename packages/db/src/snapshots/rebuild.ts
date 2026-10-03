import { computeNetWorth } from '@open-wallet/domain';
import type { PrismaClient } from '../generated/prisma/client.js';

export interface RebuildOptions {
  tenantId: string;
  /** Start date, as `YYYY-MM-DD`. Default: the household's first entry. */
  from?: string;
  /** End date, as `YYYY-MM-DD`. Default: today. */
  to?: string;
}

export interface RebuildResult {
  tenantId: string;
  accounts: number;
  days: number;
  from: string;
  to: string;
}

function toIsoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function fromIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function addDays(date: Date, count: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + count);
  return next;
}

const COUNTED_STATUSES = ['POSTED', 'PENDING'] as const;

/**
 * Rebuilds `AccountBalanceSnapshot` and `NetWorthSnapshot` from the ledger, for a
 * household and a date range.
 *
 * The ledger remains the only source of truth. These two tables are only a cache, and
 * this function is the guarantee that they rebuild identically after a purge:
 * `snapshots:rebuild` is never a one-way trip.
 *
 * A day without activity still gets a row, with the previous day's balance carried
 * forward: that is what makes a continuous curve rather than a cloud of points spaced
 * at the whim of entries.
 */
export async function rebuildSnapshots(
  prisma: PrismaClient,
  options: RebuildOptions,
): Promise<RebuildResult> {
  const { tenantId } = options;

  const accounts = await prisma.account.findMany({
    where: { tenantId, kind: { in: ['ASSET', 'LIABILITY'] }, deletedAt: null },
    select: { id: true, kind: true, excludeFromNetWorth: true },
  });

  const today = fromIsoDate(toIsoDate(new Date()));
  const to = options.to ? fromIsoDate(options.to) : today;

  if (accounts.length === 0) {
    const from = options.from ? fromIsoDate(options.from) : to;
    return { tenantId, accounts: 0, days: 0, from: toIsoDate(from), to: toIsoDate(to) };
  }

  const entries = await prisma.ledgerEntry.findMany({
    where: {
      tenantId,
      accountId: { in: accounts.map((account) => account.id) },
      transaction: { status: { in: [...COUNTED_STATUSES] }, deletedAt: null },
    },
    select: { accountId: true, bookedAt: true, amountCents: true },
    orderBy: { bookedAt: 'asc' },
  });

  const from = options.from ? fromIsoDate(options.from) : (entries[0]?.bookedAt ?? today);

  // Signed delta per (account, day) — a day without entries is not in it.
  const deltaByAccountDay = new Map<string, Map<string, number>>();
  for (const account of accounts) {
    deltaByAccountDay.set(account.id, new Map());
  }
  for (const entry of entries) {
    const day = toIsoDate(entry.bookedAt);
    const perAccount = deltaByAccountDay.get(entry.accountId);
    if (!perAccount) {
      continue;
    }
    perAccount.set(day, (perAccount.get(day) ?? 0) + Number(entry.amountCents));
  }

  const running = new Map(accounts.map((account) => [account.id, 0]));
  const balanceRows: { accountId: string; onDate: Date; balanceCents: bigint }[] = [];
  const netWorthRows: {
    onDate: Date;
    assetsCents: bigint;
    liabilitiesCents: bigint;
    netCents: bigint;
  }[] = [];

  let days = 0;
  for (let cursor = from; cursor <= to; cursor = addDays(cursor, 1), days++) {
    const day = toIsoDate(cursor);

    for (const account of accounts) {
      const delta = deltaByAccountDay.get(account.id)?.get(day) ?? 0;
      running.set(account.id, (running.get(account.id) ?? 0) + delta);
    }

    for (const account of accounts) {
      balanceRows.push({
        accountId: account.id,
        onDate: cursor,
        balanceCents: BigInt(running.get(account.id) ?? 0),
      });
    }

    const netWorth = computeNetWorth(
      accounts.map((account) => ({
        kind: account.kind as 'ASSET' | 'LIABILITY',
        balanceCents: running.get(account.id) ?? 0,
        excludeFromNetWorth: account.excludeFromNetWorth,
      })),
    );

    netWorthRows.push({
      onDate: cursor,
      assetsCents: BigInt(netWorth.assetsCents),
      liabilitiesCents: BigInt(netWorth.liabilitiesCents),
      netCents: BigInt(netWorth.netCents),
    });
  }

  await prisma.$transaction([
    prisma.accountBalanceSnapshot.deleteMany({
      where: {
        tenantId,
        accountId: { in: accounts.map((account) => account.id) },
        onDate: { gte: from, lte: to },
      },
    }),
    prisma.netWorthSnapshot.deleteMany({
      where: { tenantId, onDate: { gte: from, lte: to } },
    }),
    prisma.accountBalanceSnapshot.createMany({
      data: balanceRows.map((row) => ({ ...row, tenantId })),
    }),
    prisma.netWorthSnapshot.createMany({
      data: netWorthRows.map((row) => ({ ...row, tenantId })),
    }),
  ]);

  return { tenantId, accounts: accounts.length, days, from: toIsoDate(from), to: toIsoDate(to) };
}
