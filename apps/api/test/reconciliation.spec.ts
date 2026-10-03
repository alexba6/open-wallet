import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { seedChartOfAccounts } from '@open-wallet/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AccountsService } from '../src/modules/accounts/accounts.service.js';
import { LedgerService } from '../src/modules/ledger/application/ledger.service.js';
import { ReconciliationsService } from '../src/modules/reconciliations/reconciliations.service.js';
import { RequestContextStorage } from '../src/shared/context/request-context.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

/**
 * Integration tests of reconciliation.
 *
 * Checking the computed balance against a statement, and being able to produce the
 * entry that corrects a real gap without ever classifying it as an expense.
 */
describe('Reconciliation', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let accounts: AccountsService;
  let reconciliations: ReconciliationsService;

  const tenantId = randomUUID();
  const userId = randomUUID();
  const slug = `test-reconciliation-${tenantId.slice(0, 8)}`;

  let checking = '';
  let groceries = '';

  const asTenant = <T>(fn: () => Promise<T>): Promise<T> =>
    RequestContextStorage.run({ requestId: 'test', tenantId, userId }, fn);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    accounts = app.get(AccountsService);
    reconciliations = app.get(ReconciliationsService);

    await prisma.system.tenant.create({
      data: { id: tenantId, name: 'Reconciliation test', slug },
    });
    await prisma.system.user.create({
      data: { id: userId, oidcSub: `sub-${userId}`, email: `${userId}@test.local` },
    });
    await seedChartOfAccounts(prisma.system, tenantId);

    groceries = (
      await prisma.system.account.findFirstOrThrow({
        where: { tenantId, slug: 'expense.food.groceries' },
        select: { id: true },
      })
    ).id;

    checking = (
      await asTenant(() =>
        accounts.create(
          {
            kind: 'ASSET',
            name: 'checking',
            currency: 'EUR',
            excludeFromNetWorth: false,
            openingBalanceCents: 100_000,
            openingBalanceDate: '2026-07-01',
          },
          userId,
        ),
      )
    ).id;

    await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: '2026-07-10',
          description: 'Groceries',
          status: 'POSTED',
          lines: [{ categoryId: groceries, amountCents: 4500 }],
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

  it('a statement confirming the computation closes immediately, without adjustment', async () => {
    const result = await asTenant(() =>
      reconciliations.create({
        accountId: checking,
        statementDate: '2026-07-15',
        statementBalanceCents: 95_500, // 100 000 - 4 500, exact
      }),
    );

    expect(result.status).toBe('BALANCED');
    expect(result.differenceCents).toBe(0);
    expect(result.adjustmentTransactionId).toBeNull();
  });

  it('a gap stays open until someone asks for its adjustment', async () => {
    const result = await asTenant(() =>
      reconciliations.create({
        accountId: checking,
        statementDate: '2026-07-20',
        statementBalanceCents: 96_000, // the bank shows €5 more than the computation
      }),
    );

    expect(result.status).toBe('OPEN');
    expect(result.differenceCents).toBe(500);

    const before = await asTenant(() => accounts.get(checking));

    const adjusted = await asTenant(() => reconciliations.adjust(result.id));

    expect(adjusted.status).toBe('ADJUSTED');
    expect(adjusted.adjustmentTransactionId).not.toBeNull();

    const after = await asTenant(() => accounts.get(checking));
    expect(after.balanceCents).toBe(before.balanceCents + 500);

    // The adjustment entry targets the dedicated equity account, not an expense
    // category — otherwise it would pollute the month's analysis.
    const transaction = await prisma.system.transaction.findUniqueOrThrow({
      where: { id: adjusted.adjustmentTransactionId ?? '' },
      include: { entries: { include: { account: true } } },
    });
    expect(transaction.kind).toBe('ADJUSTMENT');
    expect(transaction.source).toBe('RECONCILIATION');
    const counterpart = transaction.entries.find((entry) => entry.accountId !== checking);
    expect(counterpart?.account.slug).toBe('equity.rounding');
  });

  it('refuses to replay an already closed reconciliation', async () => {
    // 100,000 - 4,500 (groceries) + 500 (adjustment from the previous test) = 96,000.
    await asTenant(() =>
      reconciliations.create({
        accountId: checking,
        statementDate: '2026-07-25',
        statementBalanceCents: 96_000,
      }),
    );

    await expect(
      asTenant(() =>
        reconciliations.create({
          accountId: checking,
          statementDate: '2026-07-25',
          statementBalanceCents: 96_000,
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses to adjust an already balanced reconciliation', async () => {
    const result = await asTenant(() =>
      reconciliations.create({
        accountId: checking,
        statementDate: '2026-07-30',
        statementBalanceCents: 96_000,
      }),
    );

    await expect(asTenant(() => reconciliations.adjust(result.id))).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});
