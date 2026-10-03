import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { seedChartOfAccounts } from '@open-wallet/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AccountsService } from '../src/modules/accounts/accounts.service.js';
import { LedgerService } from '../src/modules/ledger/application/ledger.service.js';
import { RequestContextStorage } from '../src/shared/context/request-context.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

/**
 * Integration tests of the ledger.
 *
 * They require a real database (`pnpm infra:up`), and that is the point: what is
 * checked here are PostgreSQL's guarantees, not those of the code calling it. A test
 * that mocked the database would prove nothing.
 */
describe('General ledger', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let accounts: AccountsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const otherTenantId = randomUUID();
  const slug = `test-${tenantId.slice(0, 8)}`;

  let checking = '';
  let savings = '';
  let groceries = '';
  let pharmacy = '';
  let refunds = '';
  let neighbourAccount = '';

  /** Runs in the context of the test household, as a request would. */
  const asTenant = <T>(fn: () => Promise<T>): Promise<T> =>
    RequestContextStorage.run({ requestId: 'test', tenantId, userId }, fn);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    accounts = app.get(AccountsService);

    await prisma.system.tenant.create({ data: { id: tenantId, name: 'Test', slug } });
    await prisma.system.tenant.create({
      data: { id: otherTenantId, name: 'Neighbour', slug: `${slug}-neighbour` },
    });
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
    pharmacy = await bySlug('expense.health.pharmacy');
    refunds = await bySlug('income.refunds.health');

    checking = (
      await asTenant(() =>
        accounts.create(
          { kind: 'ASSET', name: 'checking', currency: 'EUR', excludeFromNetWorth: false },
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

    neighbourAccount = (
      await prisma.system.account.create({
        data: {
          tenantId: otherTenantId,
          kind: 'ASSET',
          name: 'Neighbour’s checking account',
          slug: 'asset.checking',
          path: 'asset/checking',
        },
        select: { id: true },
      })
    ).id;
  }, 60_000);

  afterAll(async () => {
    await prisma.system.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    await prisma.system.user.deleteMany({ where: { id: userId } });
    await app?.close();
  });

  describe('the balance invariant', () => {
    it('rejects a lone entry, at the database level', async () => {
      // The domain and the service are deliberately bypassed: PostgreSQL is being put
      // to the test, not the application-level validation.
      const attempt = prisma.system.$transaction(async (tx) => {
        const transaction = await tx.transaction.create({
          data: {
            tenantId,
            kind: 'EXPENSE',
            bookedAt: new Date('2026-08-20T00:00:00.000Z'),
            description: 'Lone entry',
            amountCents: 1000n,
          },
          select: { id: true },
        });

        await tx.ledgerEntry.create({
          data: {
            tenantId,
            transactionId: transaction.id,
            accountId: groceries,
            amountCents: 1000n,
            bookedAt: new Date('2026-08-20T00:00:00.000Z'),
          },
        });
      });

      await expect(attempt).rejects.toThrow(/at least two entries/i);
    });

    it('rejects an unbalanced pair, at the database level', async () => {
      const attempt = prisma.system.$transaction(async (tx) => {
        const transaction = await tx.transaction.create({
          data: {
            tenantId,
            kind: 'EXPENSE',
            bookedAt: new Date('2026-08-20T00:00:00.000Z'),
            description: 'Unbalanced pair',
            amountCents: 1000n,
          },
          select: { id: true },
        });

        await tx.ledgerEntry.createMany({
          data: [
            {
              tenantId,
              transactionId: transaction.id,
              accountId: groceries,
              amountCents: 1000n,
              bookedAt: new Date('2026-08-20T00:00:00.000Z'),
            },
            {
              tenantId,
              transactionId: transaction.id,
              accountId: checking,
              amountCents: -900n,
              bookedAt: new Date('2026-08-20T00:00:00.000Z'),
            },
          ],
        });
      });

      await expect(attempt).rejects.toThrow(/unbalanced/i);
    });

    it('rejects an entry targeting an account of another household', async () => {
      const attempt = prisma.system.$transaction(async (tx) => {
        const transaction = await tx.transaction.create({
          data: {
            tenantId,
            kind: 'EXPENSE',
            bookedAt: new Date('2026-08-20T00:00:00.000Z'),
            description: 'Cross-household leak',
            amountCents: 1000n,
          },
          select: { id: true },
        });

        await tx.ledgerEntry.createMany({
          data: [
            {
              tenantId,
              transactionId: transaction.id,
              accountId: groceries,
              amountCents: 1000n,
              bookedAt: new Date('2026-08-20T00:00:00.000Z'),
            },
            {
              tenantId,
              transactionId: transaction.id,
              accountId: neighbourAccount,
              amountCents: -1000n,
              bookedAt: new Date('2026-08-20T00:00:00.000Z'),
            },
          ],
        });
      });

      await expect(attempt).rejects.toThrow();
    });
  });

  describe('recording', () => {
    it('records a balanced expense', async () => {
      const created = await asTenant(() =>
        ledger.create(
          {
            kind: 'EXPENSE',
            accountId: checking,
            bookedAt: '2026-08-01',
            description: 'Carrefour groceries',
            status: 'POSTED',
            lines: [{ categoryId: groceries, amountCents: 4590 }],
          },
          userId,
        ),
      );

      expect(created.amountCents).toBe(4590);
      expect(created.entries).toHaveLength(2);
      expect(created.entries.reduce((sum, entry) => sum + entry.amountCents, 0)).toBe(0);
    });

    it('splits a partially refunded receipt', async () => {
      const created = await asTenant(() =>
        ledger.create(
          {
            kind: 'EXPENSE',
            accountId: checking,
            bookedAt: '2026-08-02',
            description: 'Pharmacy',
            status: 'POSTED',
            lines: [
              { categoryId: pharmacy, amountCents: 3200 },
              { categoryId: refunds, amountCents: -1800 },
            ],
          },
          userId,
        ),
      );

      expect(created.amountCents).toBe(1400);
      expect(created.entries).toHaveLength(3);
      const surLeCcp = created.entries.find((entry) => entry.accountId === checking);
      expect(surLeCcp?.amountCents).toBe(-1400);
    });

    it('refuses a line targeting a real account rather than a category', async () => {
      await expect(
        asTenant(() =>
          ledger.create(
            {
              kind: 'EXPENSE',
              accountId: checking,
              bookedAt: '2026-08-03',
              description: 'Invalid line',
              status: 'POSTED',
              lines: [{ categoryId: savings, amountCents: 1000 }],
            },
            userId,
          ),
        ),
      ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
    });
  });

  describe('transfers', () => {
    it('shows up nowhere in expenses — the structural guarantee', async () => {
      await asTenant(() =>
        ledger.transfer(
          {
            fromAccountId: checking,
            toAccountId: savings,
            amountCents: 50_000,
            bookedAt: '2026-08-05',
            description: 'Monthly savings',
            status: 'POSTED',
          },
          userId,
        ),
      );

      // Sum of all entries on EXPENSE accounts.
      const expenses = await prisma.system.ledgerEntry.aggregate({
        where: { tenantId, account: { kind: 'EXPENSE' } },
        _sum: { amountCents: true },
      });

      // 4590 (groceries) + 3200 (pharmacy): the €500 transfer is not in it.
      expect(Number(expenses._sum.amountCents)).toBe(7790);
    });

    it('refuses a transfer to a category', async () => {
      await expect(
        asTenant(() =>
          ledger.transfer(
            {
              fromAccountId: checking,
              toAccountId: groceries,
              amountCents: 1000,
              bookedAt: '2026-08-06',
              description: 'Impossible transfer',
              status: 'POSTED',
            },
            userId,
          ),
        ),
      ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
    });
  });

  describe('balances', () => {
    it('derives the balance from entries, without ever storing it', async () => {
      const list = await asTenant(() =>
        accounts.list({ kind: ['ASSET'], includeArchived: false, withBalance: true }),
      );

      const checkingAccount = list.find((account) => account.id === checking);
      const savingsAccount = list.find((account) => account.id === savings);

      // -4590 - 1400 - 50000
      expect(checkingAccount?.balanceCents).toBe(-55_990);
      expect(savingsAccount?.balanceCents).toBe(50_000);
    });
  });

  describe('suppression', () => {
    it('archives the transaction and removes its accounting impact', async () => {
      const created = await asTenant(() =>
        ledger.create(
          {
            kind: 'EXPENSE',
            accountId: checking,
            bookedAt: '2026-08-10',
            description: 'To be deleted',
            status: 'POSTED',
            lines: [{ categoryId: groceries, amountCents: 1234 }],
          },
          userId,
        ),
      );

      await asTenant(() => ledger.remove(created.id, userId));

      // The transaction stays in the database for auditing…
      const archived = await prisma.system.transaction.findUnique({ where: { id: created.id } });
      expect(archived?.deletedAt).not.toBeNull();

      // …but its entries disappear, otherwise the balances would lie.
      const remaining = await prisma.system.ledgerEntry.count({
        where: { transactionId: created.id },
      });
      expect(remaining).toBe(0);

      await expect(asTenant(() => ledger.get(created.id))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  describe('audit log', () => {
    it('records creation and deletion, without the business code having asked', async () => {
      const created = await asTenant(() =>
        ledger.create(
          {
            kind: 'EXPENSE',
            accountId: checking,
            bookedAt: '2026-08-12',
            description: 'Traced by the audit log',
            status: 'POSTED',
            lines: [{ categoryId: groceries, amountCents: 999 }],
          },
          userId,
        ),
      );

      await asTenant(() =>
        ledger.update({ id: created.id, description: 'Corrected label' }, userId),
      );
      await asTenant(() => ledger.remove(created.id, userId));

      const entries = await prisma.system.auditLog.findMany({
        where: { tenantId, entityType: 'Transaction', entityId: created.id },
        orderBy: { createdAt: 'asc' },
      });

      expect(entries.map((entry) => entry.action)).toEqual(['CREATE', 'UPDATE', 'DELETE']);
      expect(entries.every((entry) => entry.actorUserId === userId)).toBe(true);

      // The diff points at the modified field, not at two full copies of the row.
      const patch = entries[1]?.patch as { path: string; from: unknown; value: unknown }[];
      const description = patch.find((operation) => operation.path === '/description');
      expect(description?.from).toBe('Traced by the audit log');
      expect(description?.value).toBe('Corrected label');
    });

    it('records nothing when an update changes nothing', async () => {
      const created = await asTenant(() =>
        ledger.create(
          {
            kind: 'EXPENSE',
            accountId: checking,
            bookedAt: '2026-08-13',
            description: 'Unchanged',
            status: 'POSTED',
            lines: [{ categoryId: groceries, amountCents: 111 }],
          },
          userId,
        ),
      );

      await asTenant(() => ledger.update({ id: created.id, description: 'Unchanged' }, userId));

      const entries = await prisma.system.auditLog.findMany({
        where: { tenantId, entityType: 'Transaction', entityId: created.id },
      });

      expect(entries.map((entry) => entry.action)).toEqual(['CREATE']);
    });
  });

  describe('sorting and pagination', () => {
    const AMOUNTS = [500, 100, 400, 200, 300];

    beforeAll(async () => {
      for (const [index, amountCents] of AMOUNTS.entries()) {
        await asTenant(() =>
          ledger.create(
            {
              kind: 'EXPENSE',
              accountId: checking,
              bookedAt: '2026-08-15',
              description: `Sort ${String.fromCharCode(69 - index)}`, // E, D, C, B, A
              status: 'POSTED',
              lines: [{ categoryId: groceries, amountCents }],
            },
            userId,
          ),
        );
      }
    });

    it('sorts by amount rather than by date, simply by changing sortBy', async () => {
      const page = await asTenant(() =>
        ledger.list({
          includeDescendants: true,
          statuses: ['POSTED', 'PENDING'],
          limit: 50,
          sortBy: 'amountCents',
          order: 'asc',
          search: 'Sort ',
        }),
      );

      expect(page.items.map((item) => item.amountCents)).toEqual([100, 200, 300, 400, 500]);
    });

    it('sorts by description', async () => {
      const page = await asTenant(() =>
        ledger.list({
          includeDescendants: true,
          statuses: ['POSTED', 'PENDING'],
          limit: 50,
          sortBy: 'description',
          order: 'asc',
          search: 'Sort ',
        }),
      );

      expect(page.items.map((item) => item.description)).toEqual([
        'Sort A',
        'Sort B',
        'Sort C',
        'Sort D',
        'Sort E',
      ]);
    });

    it('paginates by cursor on a non-chronological sort, without duplicates or gaps', async () => {
      const seen: number[] = [];
      let cursor: string | undefined;

      for (let guard = 0; guard < 10; guard++) {
        const page = await asTenant(() =>
          ledger.list({
            includeDescendants: true,
            statuses: ['POSTED', 'PENDING'],
            limit: 2,
            sortBy: 'amountCents',
            order: 'asc',
            search: 'Sort ',
            cursor,
          }),
        );

        seen.push(...page.items.map((item) => item.amountCents));
        if (!page.nextCursor) {
          break;
        }
        cursor = page.nextCursor;
      }

      expect(seen).toEqual([100, 200, 300, 400, 500]);
    });

    it('ignores a cursor meant for another sort, instead of paginating wrongly', async () => {
      const byAmount = await asTenant(() =>
        ledger.list({
          includeDescendants: true,
          statuses: ['POSTED', 'PENDING'],
          limit: 2,
          sortBy: 'amountCents',
          order: 'asc',
          search: 'Sort ',
        }),
      );

      // This cursor was issued for a sort by amount; here it is sent with a sort by
      // description, which has no reason to share its boundary.
      const page = await asTenant(() =>
        ledger.list({
          includeDescendants: true,
          statuses: ['POSTED', 'PENDING'],
          limit: 2,
          sortBy: 'description',
          order: 'asc',
          search: 'Sort ',
          cursor: byAmount.nextCursor ?? undefined,
        }),
      );

      // First page of the sort by description, not a wrong continuation.
      expect(page.items.map((item) => item.description)).toEqual(['Sort A', 'Sort B']);
    });
  });

  describe('editing a transfer', () => {
    it('rebuilds the entries rather than touching them up, same path as on creation', async () => {
      const created = await asTenant(() =>
        ledger.transfer(
          {
            fromAccountId: checking,
            toAccountId: savings,
            amountCents: 10_000,
            bookedAt: '2026-08-16',
            description: 'Transfer to correct',
            status: 'POSTED',
          },
          userId,
        ),
      );

      const edited = await asTenant(() =>
        ledger.update({ id: created.id, amountCents: 15_000 }, userId),
      );

      expect(edited.amountCents).toBe(15_000);
      const toEntry = edited.entries.find((entry) => entry.position === 0);
      const fromEntry = edited.entries.find((entry) => entry.position === 1);
      expect(toEntry).toMatchObject({ accountId: savings, amountCents: 15_000 });
      expect(fromEntry).toMatchObject({ accountId: checking, amountCents: -15_000 });

      // Still exactly two entries: the old pair did not survive next to the new one.
      const entries = await prisma.system.ledgerEntry.count({
        where: { transactionId: created.id },
      });
      expect(entries).toBe(2);
    });

    it('changes accounts without ever touching a category', async () => {
      const created = await asTenant(() =>
        ledger.transfer(
          {
            fromAccountId: checking,
            toAccountId: savings,
            amountCents: 5_000,
            bookedAt: '2026-08-17',
            description: 'Transfer to reassign',
            status: 'POSTED',
          },
          userId,
        ),
      );

      const edited = await asTenant(() =>
        ledger.update({ id: created.id, fromAccountId: savings, toAccountId: checking }, userId),
      );

      const toEntry = edited.entries.find((entry) => entry.position === 0);
      const fromEntry = edited.entries.find((entry) => entry.position === 1);
      expect(toEntry?.accountId).toBe(checking);
      expect(fromEntry?.accountId).toBe(savings);
    });

    it('still refuses category lines on a transfer', async () => {
      const created = await asTenant(() =>
        ledger.transfer(
          {
            fromAccountId: checking,
            toAccountId: savings,
            amountCents: 1_000,
            bookedAt: '2026-08-18',
            description: 'Transfer',
            status: 'POSTED',
          },
          userId,
        ),
      );

      await expect(
        asTenant(() =>
          ledger.update(
            { id: created.id, lines: [{ categoryId: groceries, amountCents: 1000 }] },
            userId,
          ),
        ),
      ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
    });
  });

  describe('isolation', () => {
    it('does not show the transactions of the neighbouring household', async () => {
      const page = await RequestContextStorage.run(
        { requestId: 'test', tenantId: otherTenantId, userId },
        () =>
          ledger.list({
            includeDescendants: true,
            statuses: ['POSTED', 'PENDING'],
            limit: 50,
            sortBy: 'bookedAt',
            order: 'desc',
          }),
      );

      expect(page.items).toHaveLength(0);
    });
  });

  describe('default chart of accounts', () => {
    it('leaves a household with its own categories as it is', async () => {
      await prisma.system.account.create({
        data: {
          tenantId: otherTenantId,
          kind: 'EXPENSE',
          name: 'Own category',
          slug: 'expense.own',
          path: 'expense/own',
        },
      });

      await seedChartOfAccounts(prisma.system, otherTenantId);

      const slugs = (
        await prisma.system.account.findMany({
          where: { tenantId: otherTenantId },
          select: { slug: true },
        })
      ).map((account) => account.slug);
      expect(slugs).toContain('equity.opening');
      expect(slugs).toContain('equity.rounding');
      expect(slugs).not.toContain('expense.food.groceries');
    });
  });
});
