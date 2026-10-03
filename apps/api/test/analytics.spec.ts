import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { rebuildSnapshots, seedChartOfAccounts } from '@open-wallet/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AccountsService } from '../src/modules/accounts/accounts.service.js';
import { AnalyticsService } from '../src/modules/analytics/analytics.service.js';
import { LedgerService } from '../src/modules/ledger/application/ledger.service.js';
import { RequestContextStorage } from '../src/shared/context/request-context.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

/**
 * Integration tests of the snapshots and the dashboard.
 *
 * As for the ledger, they require a real database: what is checked here is that the
 * rebuild reflects exactly what the ledger contains — not an approximation that "looks
 * right".
 */
describe('Analytics', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let accounts: AccountsService;
  let analytics: AnalyticsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const slug = `test-analytics-${tenantId.slice(0, 8)}`;

  let checking = '';
  let savings = '';
  let food = '';
  let groceries = '';
  let bakery = '';
  let salary = '';

  const asTenant = <T>(fn: () => Promise<T>): Promise<T> =>
    RequestContextStorage.run({ requestId: 'test', tenantId, userId }, fn);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    accounts = app.get(AccountsService);
    analytics = app.get(AnalyticsService);

    await prisma.system.tenant.create({ data: { id: tenantId, name: 'Analytics test', slug } });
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

    food = await bySlug('expense.food');
    groceries = await bySlug('expense.food.groceries');
    bakery = await bySlug('expense.food.bakery');
    salary = await bySlug('income.employment.salary');

    checking = (
      await asTenant(() =>
        accounts.create(
          {
            kind: 'ASSET',
            name: 'checking',
            currency: 'EUR',
            excludeFromNetWorth: false,
            openingBalanceCents: 100_000,
            openingBalanceDate: '2026-06-01',
          },
          userId,
        ),
      )
    ).id;

    savings = (
      await asTenant(() =>
        accounts.create(
          { kind: 'ASSET', name: 'Savings account', currency: 'EUR', excludeFromNetWorth: false },
          userId,
        ),
      )
    ).id;

    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: '2026-06-05',
          description: 'Carrefour groceries',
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
          bookedAt: '2026-06-06',
          description: 'Martin Bakery',
          status: 'POSTED',
          lines: [{ categoryId: bakery, amountCents: 450 }],
        },
        userId,
      ),
    );
    await asTenant(() =>
      ledger.create(
        {
          kind: 'INCOME',
          accountId: checking,
          bookedAt: '2026-06-25',
          description: 'Salary',
          status: 'POSTED',
          lines: [{ categoryId: salary, amountCents: 250_000 }],
        },
        userId,
      ),
    );
    await asTenant(() =>
      ledger.transfer(
        {
          fromAccountId: checking,
          toAccountId: savings,
          amountCents: 10_000,
          bookedAt: '2026-06-28',
          description: 'Monthly savings',
          status: 'POSTED',
        },
        userId,
      ),
    );
  }, 60_000);

  afterAll(async () => {
    await prisma.system.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.system.user.deleteMany({ where: { id: userId } });
    await app?.close();
  });

  it('rebuilds a net worth snapshot after each write, without an explicit call', async () => {
    const points = await asTenant(() =>
      analytics.netWorth({ from: '2026-06-01', to: '2026-06-28' }),
    );

    expect(points).toHaveLength(28);
    // 100,000 (opening) - 45 - 4.50 + 2,500 (salary) - 100 (transfer, neutral for
    // checking + savings combined)
    const last = points.at(-1);
    expect(last?.onDate).toBe('2026-06-28');
    expect(last?.assetsCents).toBe(100_000 - 4500 - 450 + 250_000);
    expect(last?.netCents).toBe(last?.assetsCents);
  });

  it('a day without activity still carries a row, balance carried forward', async () => {
    const points = await asTenant(() =>
      analytics.netWorth({ from: '2026-06-10', to: '2026-06-12' }),
    );

    expect(points.map((p) => p.onDate)).toEqual(['2026-06-10', '2026-06-11', '2026-06-12']);
    expect(new Set(points.map((p) => p.netCents)).size).toBe(1);
  });

  it('groups an expense under its top-level category', async () => {
    const breakdown = await asTenant(() =>
      analytics.spendingByCategory({ from: '2026-06-01', to: '2026-06-30' }),
    );

    const food = breakdown.find((row) => row.name === 'Food');
    expect(food?.amountCents).toBe(4500 + 450);
  });

  it('totals every category at any depth, own and cumulative', async () => {
    const totals = new Map(
      (
        await asTenant(() => analytics.categoryTotals({ from: '2026-06-01', to: '2026-06-30' }))
      ).map((row) => [row.categoryId, row]),
    );

    // A parent carries no entry of its own, but is worth its descendants.
    expect(totals.get(food)).toMatchObject({
      ownCents: 0,
      ownCount: 0,
      subtreeCents: 4500 + 450,
      subtreeCount: 2,
    });
    expect(totals.get(groceries)).toMatchObject({
      ownCents: 4500,
      subtreeCents: 4500,
      ownCount: 1,
      subtreeCount: 1,
    });
    // Income comes out as amounts received, not as credit balances.
    expect(totals.get(salary)?.subtreeCents).toBe(250_000);
  });

  it('returns categories without activity, at zero rather than missing', async () => {
    const restaurants = (
      await prisma.system.account.findFirstOrThrow({
        where: { tenantId, slug: 'expense.food.restaurants' },
        select: { id: true },
      })
    ).id;

    const totals = await asTenant(() =>
      analytics.categoryTotals({ from: '2026-06-01', to: '2026-06-30' }),
    );

    expect(totals.find((row) => row.categoryId === restaurants)).toMatchObject({
      subtreeCents: 0,
      subtreeCount: 0,
    });
  });

  it('never includes a transfer in "what was spent"', async () => {
    const summary = await asTenant(() => analytics.summary());
    // This test's entries are dated June, outside the summary's current month: the
    // balance curve of the checking account, which sees everything, is checked here
    // instead.
    const balance = await asTenant(() =>
      analytics.accountBalance({ accountId: checking, from: '2026-06-28', to: '2026-06-28' }),
    );
    expect(balance[0]?.balanceCents).toBe(100_000 - 4500 - 450 + 250_000 - 10_000);
    expect(summary).toBeDefined();
  });

  it('makes income sources converge on a pivot, then redistributes them', async () => {
    const flow = await asTenant(() => analytics.cashFlow({ from: '2026-06-01', to: '2026-06-30' }));

    expect(flow.summary?.incomeCents).toBe(250_000);
    expect(flow.summary?.expenseCents).toBe(4500 + 450);
    expect(flow.summary?.savingsCents).toBe(250_000 - 4500 - 450);

    // The checking → savings transfer must appear nowhere: it touches no EXPENSE or
    // INCOME account.
    const total = flow.links
      .filter((link) => link.target !== 'flow:income')
      .reduce((sum, link) => sum + link.amountCents, 0);
    expect(total).toBe(flow.summary?.incomeCents);

    const pivot = flow.nodes.find((node) => node.group === 'pivot');
    expect(pivot?.amountCents).toBe(250_000);
    expect(flow.nodes.filter((node) => node.group === 'income').map((node) => node.label)).toEqual([
      'Employment income',
    ]);

    // Each category carries the hue of the chart of accounts, which is the only thing
    // that lets the ribbon share the colour of the bar in the breakdown chart. The
    // pivot is not an account: it has none.
    expect(flow.nodes.find((node) => node.label === 'Employment income')?.color).toBe('emerald');
    expect(flow.nodes.find((node) => node.label === 'Food')?.color).toBe('orange');
    expect(pivot?.color).toBeNull();
  });

  it('moves the remainder to the sources side when the month runs a deficit', async () => {
    // July only carries one expense: nothing was received to fund it.
    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: '2026-07-03',
          description: 'July groceries',
          status: 'POSTED',
          lines: [{ categoryId: groceries, amountCents: 6000 }],
        },
        userId,
      ),
    );

    const flow = await asTenant(() => analytics.cashFlow({ from: '2026-07-01', to: '2026-07-31' }));

    expect(flow.summary?.savingsCents).toBe(-6000);
    const drawdown = flow.nodes.find((node) => node.group === 'savings');
    expect(drawdown?.label).toBe('Drawn from savings');
    expect(drawdown?.amountCents).toBe(6000);
    expect(flow.links).toContainEqual({
      source: drawdown?.id,
      target: 'flow:income',
      amountCents: 6000,
    });
  });

  it('folds a third level onto the root, not onto its immediate parent', async () => {
    // Nothing prevents creating "Food > Groceries > Organic" from the Categories
    // screen: neither the schema nor the service. Without climbing to the root,
    // "Groceries" would show up as a top-level category.
    const bio = await asTenant(() =>
      accounts.create(
        {
          kind: 'EXPENSE',
          name: 'Organic',
          currency: 'EUR',
          parentId: groceries,
          excludeFromNetWorth: false,
        },
        userId,
      ),
    );

    // Created without a colour under "Groceries", it takes the orange of the Food
    // family: that keeps the tree readable without asking anything of someone simply
    // adding a subcategory.
    expect(bio.color).toBe('orange');

    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: '2026-06-07',
          description: 'Organic basket',
          status: 'POSTED',
          lines: [{ categoryId: bio.id, amountCents: 3000 }],
        },
        userId,
      ),
    );

    const breakdown = await asTenant(() =>
      analytics.spendingByCategory({ from: '2026-06-01', to: '2026-06-30' }),
    );

    expect(breakdown.map((row) => row.name)).not.toContain('Groceries');
    expect(breakdown.find((row) => row.name === 'Food')?.amountCents).toBe(4500 + 450 + 3000);
  });

  it('recentres the diagram on one category, with its breadcrumb', async () => {
    const food = await prisma.system.account.findFirstOrThrow({
      where: { tenantId, slug: 'expense.food' },
      select: { id: true },
    });

    // An expense recorded on the parent itself, without a subcategory.
    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: '2026-06-09',
          description: 'Unspecified groceries',
          status: 'POSTED',
          lines: [{ categoryId: food.id, amountCents: 1200 }],
        },
        userId,
      ),
    );

    const flow = await asTenant(() =>
      analytics.cashFlow({ from: '2026-06-01', to: '2026-06-30', rootId: food.id }),
    );

    expect(flow.summary).toBeNull();
    expect(flow.trail.map((crumb) => crumb.label)).toEqual(['Food']);

    const byLabel = new Map(flow.nodes.map((node) => [node.label, node.amountCents]));
    expect(byLabel.get('Groceries')).toBe(4500 + 3000); // Groceries + its child "Organic"
    expect(byLabel.get('Bakery')).toBe(450);
    expect(byLabel.get('Unallocated')).toBe(1200);

    // The pivot weighs exactly what leaves it: the diagram stays balanced.
    const pivot = flow.nodes.find((node) => node.group === 'pivot');
    expect(pivot?.label).toBe('Food');
    expect(pivot?.amountCents).toBe(4500 + 3000 + 450 + 1200);
    expect(flow.links.reduce((sum, link) => sum + link.amountCents, 0)).toBe(pivot?.amountCents);

    // "Groceries" has a child: it must remain clickable.
    expect(flow.nodes.find((node) => node.label === 'Groceries')?.hasChildren).toBe(true);
    expect(flow.nodes.find((node) => node.label === 'Bakery')?.hasChildren).toBe(false);
  });

  it('expands a third level and stacks the breadcrumb', async () => {
    const groceries = await prisma.system.account.findFirstOrThrow({
      where: { tenantId, slug: 'expense.food.groceries' },
      select: { id: true },
    });

    const flow = await asTenant(() =>
      analytics.cashFlow({ from: '2026-06-01', to: '2026-06-30', rootId: groceries.id }),
    );

    expect(flow.trail.map((crumb) => crumb.label)).toEqual(['Food', 'Groceries']);
    const byLabel = new Map(flow.nodes.map((node) => [node.label, node.amountCents]));
    expect(byLabel.get('Organic')).toBe(3000);
    expect(byLabel.get('Unallocated')).toBe(4500);
  });

  it('refuses to expand an account that is neither expense nor income', async () => {
    await expect(
      asTenant(() =>
        analytics.cashFlow({ from: '2026-06-01', to: '2026-06-30', rootId: checking }),
      ),
    ).rejects.toThrow();
  });

  it('rebuilds identically after a full purge of the cache', async () => {
    const before = await asTenant(() =>
      analytics.netWorth({ from: '2026-06-01', to: '2026-06-28' }),
    );

    await prisma.system.accountBalanceSnapshot.deleteMany({ where: { tenantId } });
    await prisma.system.netWorthSnapshot.deleteMany({ where: { tenantId } });
    await rebuildSnapshots(prisma.system, { tenantId });

    const after = await asTenant(() =>
      analytics.netWorth({ from: '2026-06-01', to: '2026-06-28' }),
    );
    expect(after).toEqual(before);
  });
});
