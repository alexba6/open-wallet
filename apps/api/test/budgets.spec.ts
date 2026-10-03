import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { seedChartOfAccounts } from '@open-wallet/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AccountsService } from '../src/modules/accounts/accounts.service.js';
import { BudgetsService } from '../src/modules/budgets/budgets.service.js';
import { LedgerService } from '../src/modules/ledger/application/ledger.service.js';
import { RequestContextStorage } from '../src/shared/context/request-context.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monthStart(offsetMonths: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1));
}

/**
 * Integration tests of budgets.
 *
 * Dates are computed relative to "today" rather than hard-coded: the window of the
 * current period depends on the real calendar, and a test dated last month would become
 * wrong next month.
 */
describe('Budgets', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let accounts: AccountsService;
  let budgets: BudgetsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const slug = `test-budgets-${tenantId.slice(0, 8)}`;

  let checking = '';
  let groceries = '';
  let bakery = '';

  const asTenant = <T>(fn: () => Promise<T>): Promise<T> =>
    RequestContextStorage.run({ requestId: 'test', tenantId, userId }, fn);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    accounts = app.get(AccountsService);
    budgets = app.get(BudgetsService);

    await prisma.system.tenant.create({ data: { id: tenantId, name: 'Budgets test', slug } });
    await prisma.system.user.create({
      data: { id: userId, oidcSub: `sub-${userId}`, email: `${userId}@test.local` },
    });
    await seedChartOfAccounts(prisma.system, tenantId);

    const bySlug = async (accountSlug: string) =>
      (
        await prisma.system.account.findFirstOrThrow({
          where: { tenantId, slug: accountSlug },
          select: { id: true },
        })
      ).id;

    groceries = await bySlug('expense.food.groceries');
    bakery = await bySlug('expense.food.bakery');

    checking = (
      await asTenant(() =>
        accounts.create(
          { kind: 'ASSET', name: 'checking', currency: 'EUR', excludeFromNetWorth: false },
          userId,
        ),
      )
    ).id;
  }, 60_000);

  afterAll(async () => {
    await prisma.system.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.system.user.deleteMany({ where: { id: userId } });
    await app?.close();
  });

  it('adds up the expenses of the whole subtree of the category', async () => {
    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: isoDate(new Date()),
          description: 'Groceries',
          status: 'POSTED',
          lines: [{ categoryId: groceries, amountCents: 4500 }],
        },
        userId,
      ),
    );
    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: isoDate(new Date()),
          description: 'Bakery',
          status: 'POSTED',
          lines: [{ categoryId: bakery, amountCents: 450 }],
        },
        userId,
      ),
    );

    // "Food", the parent — the budget must see groceries + bakery.
    const food = await prisma.system.account.findFirstOrThrow({
      where: { tenantId, slug: 'expense.food' },
      select: { id: true },
    });

    const created = await asTenant(() =>
      budgets.create({
        name: 'Monthly food',
        period: 'MONTHLY',
        startsOn: isoDate(monthStart(0)),
        lines: [{ accountId: food.id, amountCents: 30_000, rollover: false }],
      }),
    );

    expect(created.lines[0]?.spentCents).toBe(4950);
    expect(created.lines[0]?.remainingCents).toBe(30_000 - 4950);
    expect(created.currentPeriodFrom.slice(0, 7)).toBe(isoDate(monthStart(0)).slice(0, 7));

    await asTenant(() => budgets.remove(created.id));
  });

  it('carries over the unspent remainder of the previous period', async () => {
    // Last month: €100 spent out of €200 allocated → €100 left over.
    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: isoDate(monthStart(-1)),
          description: 'Bakery (previous month)',
          status: 'POSTED',
          lines: [{ categoryId: bakery, amountCents: 10_000 }],
        },
        userId,
      ),
    );

    const created = await asTenant(() =>
      budgets.create({
        name: 'Bakery with rollover',
        period: 'MONTHLY',
        startsOn: isoDate(monthStart(-1)),
        lines: [{ accountId: bakery, amountCents: 20_000, rollover: true }],
      }),
    );

    // 20,000 allocated this month + 10,000 left over from last month (20,000 - 10,000
    // spent).
    expect(created.lines[0]?.amountCents).toBe(30_000);

    await asTenant(() => budgets.remove(created.id));
  });

  it('refuses a budget on a real account', async () => {
    await expect(
      asTenant(() =>
        budgets.create({
          name: 'Invalid',
          period: 'MONTHLY',
          startsOn: isoDate(monthStart(0)),
          lines: [{ accountId: checking, amountCents: 1000, rollover: false }],
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('full cycle: creation, line update, deletion', async () => {
    const created = await asTenant(() =>
      budgets.create({
        name: 'Cycle',
        period: 'MONTHLY',
        startsOn: isoDate(monthStart(0)),
        lines: [{ accountId: groceries, amountCents: 10_000, rollover: false }],
      }),
    );

    const updated = await asTenant(() =>
      budgets.update({
        id: created.id,
        name: 'Renamed cycle',
        lines: [{ accountId: bakery, amountCents: 5000, rollover: false }],
      }),
    );

    expect(updated.name).toBe('Renamed cycle');
    expect(updated.lines).toHaveLength(1);
    expect(updated.lines[0]?.accountId).toBe(bakery);

    await asTenant(() => budgets.remove(created.id));

    await expect(asTenant(() => budgets.get(created.id))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
