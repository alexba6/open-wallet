import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { seedChartOfAccounts } from '@open-wallet/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AccountsService } from '../src/modules/accounts/accounts.service.js';
import { LedgerService } from '../src/modules/ledger/application/ledger.service.js';
import { ProductsService } from '../src/modules/products/products.service.js';
import { ReceiptItemsService } from '../src/modules/products/receipt-items.service.js';
import { RequestContextStorage } from '../src/shared/context/request-context.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

/**
 * Expense items, product catalogue and price history.
 *
 * A real database, as for the ledger: the composite FK and the CHECKs are PostgreSQL
 * guarantees, and the price history is verified in the rows it produces, not in mocked
 * calls.
 */
describe('Items and price history', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let accounts: AccountsService;
  let products: ProductsService;
  let items: ReceiptItemsService;

  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const userId = randomUUID();
  const slug = `articles-${tenantId.slice(0, 8)}`;

  let checking = '';
  let savings = '';
  let groceries = '';
  let cocaId = '';

  const asTenant = <T>(fn: () => Promise<T>, tenant = tenantId): Promise<T> =>
    RequestContextStorage.run({ requestId: 'test', tenantId: tenant, userId }, fn);

  const expense = (description: string, occurredAt?: string) =>
    asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: '2026-09-01',
          occurredAt,
          description,
          status: 'POSTED',
          lines: [{ categoryId: groceries, amountCents: 4590 }],
        },
        userId,
      ),
    );

  const observationsOf = (transactionId: string) =>
    prisma.system.priceObservation.findMany({ where: { sourceTransactionId: transactionId } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();

    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    accounts = app.get(AccountsService);
    products = app.get(ProductsService);
    items = app.get(ReceiptItemsService);

    await prisma.system.tenant.create({ data: { id: tenantId, name: 'Items', slug } });
    await prisma.system.tenant.create({
      data: { id: otherTenantId, name: 'Neighbour', slug: `${slug}-neighbour` },
    });
    await prisma.system.user.create({
      data: { id: userId, oidcSub: `sub-${userId}`, email: `${userId}@articles.local` },
    });
    await seedChartOfAccounts(prisma.system, tenantId);

    groceries = (
      await prisma.system.account.findFirstOrThrow({
        where: { tenantId, slug: 'expense.food.groceries' },
        select: { id: true },
      })
    ).id;

    for (const [name, assign] of [
      ['checking', (id: string) => (checking = id)],
      ['Savings account', (id: string) => (savings = id)],
    ] as const) {
      const created = await asTenant(() =>
        accounts.create(
          { kind: 'ASSET', name, currency: 'EUR', excludeFromNetWorth: false },
          userId,
        ),
      );
      assign(created.id);
    }
  }, 60_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.system.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
      await prisma.system.user.deleteMany({ where: { id: userId } });
    }
    await app?.close();
  });

  describe('recording items', () => {
    it('creates products on the fly without duplicating a label written differently', async () => {
      const transaction = await expense('Carrefour groceries');

      const saved = await asTenant(() =>
        items.replace(transaction.id, [
          {
            productLabel: 'Coca-Cola Zero 1.5L',
            quantity: 2,
            unitPriceCents: 189,
            discountCents: 0,
          },
          {
            productLabel: 'coca cola ZERO 1.5l',
            quantity: 1,
            unitPriceCents: 189,
            discountCents: 0,
          },
          {
            productLabel: 'Vine tomatoes',
            quantity: 0.457,
            unitPriceCents: 299,
            discountCents: 0,
          },
        ]),
      );

      expect(saved.map((item) => item.totalCents)).toEqual([378, 189, 137]);
      expect(saved[1]?.productId).toBe(saved[0]?.productId);
      expect(saved[1]?.rawLabel).toBe('Coca-Cola Zero 1.5L');
      expect(saved[2]?.quantity).toBe(0.457);
      expect(await prisma.system.product.count({ where: { tenantId } })).toBe(2);

      cocaId = saved[0]?.productId ?? '';
    });

    it('never touches the ledger, even when the items do not add up to the total', async () => {
      const transaction = await expense('Partial receipt');

      await asTenant(() =>
        items.replace(transaction.id, [
          { productId: cocaId, quantity: 1, unitPriceCents: 189, discountCents: 0 },
        ]),
      );

      const reread = await asTenant(() => ledger.get(transaction.id));
      expect(reread.amountCents).toBe(4590);
      expect(reread.entries).toEqual(transaction.entries);
    });

    it('attaches an existing product by its identifier and deducts the discount', async () => {
      const transaction = await expense('Leclerc groceries');

      const [item] = await asTenant(() =>
        items.replace(transaction.id, [
          { productId: cocaId, quantity: 1, unitPriceCents: 199, discountCents: 20 },
        ]),
      );

      expect(item).toMatchObject({
        productId: cocaId,
        discountCents: 20,
        totalCents: 179,
        product: { canonicalLabel: 'Coca-Cola Zero 1.5L' },
      });
      expect(await prisma.system.product.count({ where: { tenantId } })).toBe(2);
    });

    it('replaces the items entirely, history included', async () => {
      const transaction = await expense('Corrected receipt');

      await asTenant(() =>
        items.replace(transaction.id, [
          { productId: cocaId, quantity: 1, unitPriceCents: 189, discountCents: 0 },
          { productLabel: 'VINE TOMATOES', quantity: 1, unitPriceCents: 299, discountCents: 0 },
        ]),
      );
      expect(await observationsOf(transaction.id)).toHaveLength(2);

      await asTenant(() =>
        items.replace(transaction.id, [
          { productId: cocaId, quantity: 3, unitPriceCents: 189, discountCents: 0 },
        ]),
      );
      expect(await asTenant(() => items.list(transaction.id))).toHaveLength(1);
      expect(await observationsOf(transaction.id)).toHaveLength(1);

      await asTenant(() => items.replace(transaction.id, []));
      expect(await asTenant(() => items.list(transaction.id))).toHaveLength(0);
      expect(await observationsOf(transaction.id)).toHaveLength(0);
    });

    it('refuses items on a transfer', async () => {
      const transfer = await asTenant(() =>
        ledger.transfer(
          {
            fromAccountId: checking,
            toAccountId: savings,
            amountCents: 1000,
            bookedAt: '2026-09-02',
            description: 'Savings',
            status: 'POSTED',
          },
          userId,
        ),
      );

      await expect(
        asTenant(() =>
          items.replace(transfer.id, [
            { productId: cocaId, quantity: 1, unitPriceCents: 100, discountCents: 0 },
          ]),
        ),
      ).rejects.toMatchObject({ code: 'UNPROCESSABLE' });
    });

    it('refuses a discount larger than the line amount, naming the item', async () => {
      const transaction = await expense('Impossible discount');

      await expect(
        asTenant(() =>
          items.replace(transaction.id, [
            { productId: cocaId, quantity: 1, unitPriceCents: 100, discountCents: 150 },
          ]),
        ),
      ).rejects.toMatchObject({
        code: 'UNPROCESSABLE',
        message: expect.stringContaining('Item 1'),
      });
    });
  });

  describe('price history', () => {
    it('dates the purchase on the day at the till and follows the displayed price, not the discount', async () => {
      const transaction = await expense('Lidl groceries', '2026-08-30');

      await asTenant(() =>
        items.replace(transaction.id, [
          { productId: cocaId, quantity: 2, unitPriceCents: 180, discountCents: 30 },
        ]),
      );

      const [observation] = await observationsOf(transaction.id);
      expect(observation?.observedAt.toISOString().slice(0, 10)).toBe('2026-08-30');
      expect(Number(observation?.unitPriceCents)).toBe(180);
    });

    it('recomputes the price per litre of every purchase when the size is corrected', async () => {
      await asTenant(() => products.update({ id: cocaId, unit: 'LITER', referenceQuantity: 1.5 }));

      const observations = await prisma.system.priceObservation.findMany({
        where: { productId: cocaId, unitPriceCents: 180n },
      });

      // €1.80 for the 1.5 L bottle → €1.20/L.
      expect(observations.length).toBeGreaterThan(0);
      expect(observations.every((row) => Number(row.normalizedPriceCents) === 120)).toBe(true);
    });

    it('removes the prices of a voided purchase, restores them, then erases them on deletion', async () => {
      const transaction = await expense('Voided purchase');
      await asTenant(() =>
        items.replace(transaction.id, [
          { productId: cocaId, quantity: 1, unitPriceCents: 189, discountCents: 0 },
        ]),
      );
      expect(await observationsOf(transaction.id)).toHaveLength(1);

      await asTenant(() => ledger.update({ id: transaction.id, status: 'VOID' }, userId));
      expect(await observationsOf(transaction.id)).toHaveLength(0);

      await asTenant(() => ledger.update({ id: transaction.id, status: 'POSTED' }, userId));
      expect(await observationsOf(transaction.id)).toHaveLength(1);

      await asTenant(() => ledger.remove(transaction.id, userId));
      expect(await observationsOf(transaction.id)).toHaveLength(0);
    });
  });

  describe('catalogue', () => {
    it('refuses a second product with an equivalent label', async () => {
      await expect(
        asTenant(() => products.create({ canonicalLabel: 'COCA-COLA zéro 1,5l', unit: 'UNIT' })),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('ranks a search by number of purchases', async () => {
      const cherry = await asTenant(() =>
        products.create({ canonicalLabel: 'Coca-Cola Cherry', unit: 'UNIT' }),
      );

      const found = await asTenant(() => products.list({ search: 'coca', limit: 10 }));

      expect(found.map((product) => product.id)).toEqual([cocaId, cherry.id]);
      expect(found[0]?.purchaseCount).toBeGreaterThan(0);
      expect(found[0]?.lastPurchase?.normalizedPriceCents).not.toBeNull();
      expect(found[1]?.purchaseCount).toBe(0);
    });

    it('refuses to delete a product still carried by an item, not an unused product', async () => {
      await expect(asTenant(() => products.remove(cocaId))).rejects.toMatchObject({
        code: 'CONFLICT',
      });

      const unused = await asTenant(() =>
        products.create({ canonicalLabel: 'Entered by mistake', unit: 'UNIT' }),
      );
      await expect(asTenant(() => products.remove(unused.id))).resolves.toEqual({ id: unused.id });
    });
  });

  describe('cloisonnement', () => {
    it('refuses the product of another household', async () => {
      const foreign = await prisma.system.product.create({
        data: {
          tenantId: otherTenantId,
          canonicalLabel: 'Neighbour product',
          normalizedLabel: 'neighbour product',
        },
        select: { id: true },
      });
      const transaction = await expense('Foreign product');

      await expect(
        asTenant(() =>
          items.replace(transaction.id, [
            { productId: foreign.id, quantity: 1, unitPriceCents: 100, discountCents: 0 },
          ]),
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('does not show the catalogue of the neighbouring household', async () => {
      const seen = await asTenant(() => products.list({ limit: 500 }), otherTenantId);
      expect(seen.map((product) => product.id)).not.toContain(cocaId);
    });

    it('the database refuses an item attached to another household’s transaction', async () => {
      const transaction = await expense('Target of an intrusion');

      await expect(
        prisma.system.receiptItem.create({
          data: {
            tenantId: otherTenantId,
            transactionId: transaction.id,
            lineIndex: 0,
            rawLabel: 'Intruder',
            unitPriceCents: 100n,
            totalCents: 100n,
          },
        }),
      ).rejects.toThrow();
    });

    it('the database refuses a zero quantity', async () => {
      const transaction = await expense('Zero quantity');

      await expect(
        prisma.system.receiptItem.create({
          data: {
            tenantId,
            transactionId: transaction.id,
            lineIndex: 0,
            rawLabel: 'Nothing',
            quantity: 0,
            unitPriceCents: 100n,
            totalCents: 0n,
          },
        }),
      ).rejects.toThrow(/receipt_items_quantity_positive/);
    });
  });

  /**
   * An accounting date N days from today: the comparison window is read relative to the
   * current date.
   */
  const daysAgo = (days: number): string =>
    new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  const merchant = async (name: string): Promise<string> =>
    (
      await prisma.system.merchant.create({
        data: { tenantId, name, normalizedName: `${name.toLowerCase()} ${randomUUID()}` },
        select: { id: true },
      })
    ).id;

  const purchase = async (
    productId: string,
    merchantId: string,
    days: number,
    unitPriceCents: number,
  ) => {
    const transaction = await asTenant(() =>
      ledger.create(
        {
          kind: 'EXPENSE',
          accountId: checking,
          bookedAt: daysAgo(days),
          description: `Purchase at D-${days}`,
          merchantId,
          status: 'POSTED',
          lines: [{ categoryId: groceries, amountCents: unitPriceCents }],
        },
        userId,
      ),
    );
    await asTenant(() =>
      items.replace(transaction.id, [{ productId, quantity: 1, unitPriceCents, discountCents: 0 }]),
    );
    return transaction;
  };

  describe('product page', () => {
    it('compares stores on their last price, old prices set aside', async () => {
      const milk = await asTenant(() =>
        products.create({ canonicalLabel: 'Milk page 1 L', unit: 'LITER', referenceQuantity: 1 }),
      );
      const [lidl, carrefour, biocoop] = [
        await merchant('Lidl'),
        await merchant('Carrefour'),
        await merchant('Biocoop'),
      ];

      // Biocoop was the cheapest, but too long ago to count.
      await purchase(milk.id, biocoop, 200, 80);
      await purchase(milk.id, carrefour, 30, 99);
      await purchase(milk.id, carrefour, 10, 129);
      await purchase(milk.id, lidl, 5, 109);

      const history = await asTenant(() => products.priceHistory(milk.id));

      expect(history.points.map((point) => point.observedAt)).toEqual([
        daysAgo(200),
        daysAgo(30),
        daysAgo(10),
        daysAgo(5),
      ]);
      expect(history.points[3]).toMatchObject({
        merchantName: 'Lidl',
        unitPriceCents: 109,
        normalizedPriceCents: 109,
        transactionDescription: 'Purchase at D-5',
      });

      expect(history.byMerchant.map((row) => [row.merchantName, row.cheapest, row.stale])).toEqual([
        ['Lidl', true, false],
        ['Carrefour', false, false],
        ['Biocoop', false, true],
      ]);
      expect(history.byMerchant[1]).toMatchObject({
        purchaseCount: 2,
        lastNormalizedPriceCents: 129,
        minNormalizedPriceCents: 99,
      });
    });

    it('returns neither the page nor the history of a neighbouring household’s product', async () => {
      const owned = await asTenant(() =>
        products.create({ canonicalLabel: 'Private product', unit: 'UNIT' }),
      );

      await expect(asTenant(() => products.get(owned.id))).resolves.toMatchObject({
        canonicalLabel: 'Private product',
      });
      await expect(asTenant(() => products.get(owned.id), otherTenantId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(
        asTenant(() => products.priceHistory(owned.id), otherTenantId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('merging duplicates', () => {
    let targetId = '';
    let sourceId = '';
    let mergedTransactionId = '';

    it('takes over the purchases of the duplicate and recomputes their prices with the size of the target', async () => {
      const target = await asTenant(() =>
        products.create({
          canonicalLabel: 'Sparkling water 1.5 L',
          unit: 'LITER',
          referenceQuantity: 1.5,
        }),
      );
      const source = await asTenant(() =>
        products.create({
          canonicalLabel: 'sparkling water bottle',
          unit: 'UNIT',
          brand: 'Fizzy Spring',
        }),
      );
      targetId = target.id;
      sourceId = source.id;

      const transaction = await expense('Groceries with a duplicate');
      mergedTransactionId = transaction.id;
      await asTenant(() =>
        items.replace(transaction.id, [
          { productId: source.id, quantity: 1, unitPriceCents: 150, discountCents: 0 },
        ]),
      );
      expect(Number((await observationsOf(transaction.id))[0]?.normalizedPriceCents)).toBe(150);

      const merged = await asTenant(() => products.merge(source.id, target.id));

      expect(merged).toMatchObject({ id: target.id, purchaseCount: 1, brand: 'Fizzy Spring' });
      expect(await prisma.system.product.findUnique({ where: { id: source.id } })).toBeNull();

      const [item] = await asTenant(() => items.list(transaction.id));
      // The item changes product but keeps the label that was typed.
      expect(item).toMatchObject({ productId: target.id, rawLabel: 'sparkling water bottle' });

      const [observation] = await observationsOf(transaction.id);
      // €1.50 for the 1.5 L bottle → €1.00/L, and no longer €1.50 each.
      expect(observation?.productId).toBe(target.id);
      expect(Number(observation?.normalizedPriceCents)).toBe(100);
    });

    it('makes the old label land on the target, when recording and when searching', async () => {
      const before = await prisma.system.product.count({ where: { tenantId } });
      const transaction = await expense('Groceries after the merge');

      const [item] = await asTenant(() =>
        items.replace(transaction.id, [
          {
            productLabel: 'Sparkling Water — bottle',
            quantity: 1,
            unitPriceCents: 150,
            discountCents: 0,
          },
        ]),
      );

      expect(item?.productId).toBe(targetId);
      expect(await prisma.system.product.count({ where: { tenantId } })).toBe(before);

      const found = await asTenant(() => products.list({ search: 'bottle', limit: 10 }));
      expect(found.map((product) => product.id)).toContain(targetId);
    });

    it('refuses to create a product under the other name of an existing product', async () => {
      await expect(
        asTenant(() => products.create({ canonicalLabel: 'SPARKLING WATER BOTTLE', unit: 'UNIT' })),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('Sparkling water 1.5 L'),
      });
    });

    it('refuses to merge a product with itself or with that of another household', async () => {
      await expect(asTenant(() => products.merge(targetId, targetId))).rejects.toMatchObject({
        code: 'UNPROCESSABLE',
      });

      const foreign = await prisma.system.product.create({
        data: {
          tenantId: otherTenantId,
          canonicalLabel: 'Neighbour duplicate',
          normalizedLabel: 'neighbour duplicate',
        },
        select: { id: true },
      });

      await expect(asTenant(() => products.merge(foreign.id, targetId))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(asTenant(() => products.merge(targetId, foreign.id))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      // A refused merge leaves nothing behind.
      expect(await asTenant(() => items.list(mergedTransactionId))).toHaveLength(1);
      expect(sourceId).not.toBe(targetId);
    });

    it('keeps the old name of a renamed product', async () => {
      const yoghurt = await asTenant(() =>
        products.create({ canonicalLabel: 'Plain yoghurt x4', unit: 'UNIT', referenceQuantity: 4 }),
      );
      await asTenant(() =>
        products.update({ id: yoghurt.id, canonicalLabel: 'Plain yoghurts ×4' }),
      );

      const transaction = await expense('Yoghurts');
      const [item] = await asTenant(() =>
        items.replace(transaction.id, [
          { productLabel: 'plain YOGHURT x4', quantity: 1, unitPriceCents: 199, discountCents: 0 },
        ]),
      );

      expect(item?.productId).toBe(yoghurt.id);
    });

    it('never lets an alias of the neighbouring household capture a label recorded here', async () => {
      const foreign = await prisma.system.product.create({
        data: {
          tenantId: otherTenantId,
          canonicalLabel: 'Aliased product',
          normalizedLabel: 'aliased product',
        },
        select: { id: true },
      });
      await prisma.system.productAlias.create({
        data: {
          tenantId: otherTenantId,
          productId: foreign.id,
          rawLabel: 'Neighbour secret name',
          normalizedLabel: 'neighbour secret name',
        },
      });

      const transaction = await expense('Neighbour label');
      const [item] = await asTenant(() =>
        items.replace(transaction.id, [
          {
            productLabel: 'Neighbour secret name',
            quantity: 1,
            unitPriceCents: 100,
            discountCents: 0,
          },
        ]),
      );

      expect(item?.productId).not.toBe(foreign.id);
      expect(item?.product?.canonicalLabel).toBe('Neighbour secret name');
    });

    it('the database refuses an alias pointing to another household’s product', async () => {
      await expect(
        prisma.system.productAlias.create({
          data: {
            tenantId: otherTenantId,
            productId: targetId,
            rawLabel: 'Intruding alias',
            normalizedLabel: 'intruding alias',
          },
        }),
      ).rejects.toThrow();
    });
  });
});
