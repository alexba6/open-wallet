import { Injectable } from '@nestjs/common';
import type {
  CreateProduct,
  PriceHistory,
  Product,
  ProductFilters,
  UpdateProduct,
} from '@open-wallet/contracts';
import type { Prisma } from '@open-wallet/db';
import {
  COMPARABLE_WINDOW_DAYS,
  compareMerchantPrices,
  normalizeProductLabel,
} from '@open-wallet/domain';
import type { z } from 'zod';
import { toCents, toIsoDate } from '../../shared/mapping/cents.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { PriceObservationsService, type ScopedDb } from './price-observations.service.js';
import {
  guardDuplicateLabel,
  PRODUCT_SUMMARY_SELECT,
  toProductSummary,
} from './product-mapping.js';

type FiltersInput = z.infer<typeof ProductFilters>;
type CreateInput = z.infer<typeof CreateProduct>;
type UpdateInput = z.infer<typeof UpdateProduct> & { id: string };

const PRODUCT_SELECT = {
  ...PRODUCT_SUMMARY_SELECT,
  defaultCategoryId: true,
} as const satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>;

/** When searching, cast a wide net before ranking by purchase frequency. */
const SEARCH_POOL = 500;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly observations: PriceObservationsService,
  ) {}

  async list(filters: FiltersInput): Promise<Product[]> {
    const search = filters.search ? normalizeProductLabel(filters.search) : '';

    const rows = await this.prisma.client.product.findMany({
      // A product is also found under its other names: searching the old spelling of a
      // merged product must bring it up.
      where: search
        ? {
            OR: [
              { normalizedLabel: { contains: search } },
              { aliases: { some: { normalizedLabel: { contains: search } } } },
            ],
          }
        : {},
      select: PRODUCT_SELECT,
      orderBy: { canonicalLabel: 'asc' },
      take: search ? SEARCH_POOL : filters.limit,
    });

    const products = await this.withStats(rows);

    // Search serves autocompletion: the most purchased product is most likely the one
    // being looked for. The sort is stable, alphabetical order breaks ties.
    if (search) {
      products.sort((a, b) => b.purchaseCount - a.purchaseCount);
    }

    return products.slice(0, filters.limit);
  }

  async get(id: string): Promise<Product> {
    const [product] = await this.withStats([await this.requireProduct(id)]);
    return product as Product;
  }

  async create(input: CreateInput): Promise<Product> {
    const normalizedLabel = this.requireNormalized(input.canonicalLabel);
    await this.assertExpenseCategory(input.defaultCategoryId);
    await this.assertNotAlias(input.canonicalLabel, normalizedLabel);

    const row = await guardDuplicateLabel(() =>
      this.prisma.client.product.create({
        data: {
          tenantId: this.prisma.tenantId,
          canonicalLabel: input.canonicalLabel,
          normalizedLabel,
          brand: input.brand || null,
          unit: input.unit,
          referenceQuantity: input.referenceQuantity ?? null,
          defaultCategoryId: input.defaultCategoryId ?? null,
        },
        select: PRODUCT_SELECT,
      }),
    );

    const [product] = await this.withStats([row]);
    return product as Product;
  }

  async update(input: UpdateInput): Promise<Product> {
    const current = await this.requireProduct(input.id);
    await this.assertExpenseCategory(input.defaultCategoryId);

    const data: Prisma.ProductUncheckedUpdateInput = {};
    let renamed: { normalizedLabel: string; previousLabel: string } | null = null;

    if (input.canonicalLabel !== undefined) {
      const normalizedLabel = this.requireNormalized(input.canonicalLabel);
      await this.assertNotAlias(input.canonicalLabel, normalizedLabel, input.id);

      data.canonicalLabel = input.canonicalLabel;
      data.normalizedLabel = normalizedLabel;

      if (normalizeProductLabel(current.canonicalLabel) !== normalizedLabel) {
        renamed = { normalizedLabel, previousLabel: current.canonicalLabel };
      }
    }
    if (input.brand !== undefined) {
      data.brand = input.brand || null;
    }
    if (input.unit !== undefined) {
      data.unit = input.unit;
    }
    if (input.referenceQuantity !== undefined) {
      data.referenceQuantity = input.referenceQuantity;
    }
    if (input.defaultCategoryId !== undefined) {
      data.defaultCategoryId = input.defaultCategoryId;
    }

    const repriced = input.unit !== undefined || input.referenceQuantity !== undefined;

    await guardDuplicateLabel(() =>
      this.prisma.client.$transaction(async (tx) => {
        await tx.product.update({ where: { id: input.id }, data });

        if (renamed) {
          // The new name is no longer an "other name" of the product, the old one
          // becomes one: typed as before, it lands on the same product instead of
          // recreating a duplicate.
          await tx.productAlias.deleteMany({
            where: { productId: input.id, normalizedLabel: renamed.normalizedLabel },
          });
          await this.rememberAlias(tx, input.id, renamed.previousLabel);
        }

        if (repriced) {
          await this.observations.syncProduct(input.id, tx);
        }
      }),
    );

    return this.get(input.id);
  }

  /**
   * A product still carried by an item cannot be deleted: the item would lose what
   * makes it comparable over time. Only items of active transactions count — those of
   * an archived transaction merely lose their link (`ON DELETE SET NULL`).
   */
  async remove(id: string): Promise<{ id: string }> {
    await this.requireProduct(id);

    const used = await this.prisma.client.receiptItem.count({
      where: { productId: id, transaction: { deletedAt: null } },
    });

    if (used > 0) {
      throw LedgerErrors.conflict(
        `This product appears on ${used} item${used > 1 ? 's' : ''}: it cannot be deleted. Merge it into another one instead.`,
      );
    }

    await this.prisma.client.product.delete({ where: { id } });
    return { id };
  }

  /**
   * Price history of a product, and where to buy it.
   *
   * The comparison by store comes from the domain: it is the same rule the "cheaper
   * elsewhere" alert will apply, and it can be tested without a database.
   */
  async priceHistory(id: string): Promise<PriceHistory> {
    await this.requireProduct(id);

    const rows = await this.prisma.client.priceObservation.findMany({
      where: { productId: id },
      orderBy: [{ observedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        observedAt: true,
        merchantId: true,
        unitPriceCents: true,
        normalizedPriceCents: true,
        quantity: true,
        sourceTransactionId: true,
        merchant: { select: { name: true } },
        sourceTransaction: { select: { description: true } },
      },
    });

    const points = rows.map((row) => ({
      id: row.id,
      observedAt: toIsoDate(row.observedAt),
      merchantId: row.merchantId,
      merchantName: row.merchant?.name ?? null,
      unitPriceCents: toCents(row.unitPriceCents),
      normalizedPriceCents:
        row.normalizedPriceCents === null ? null : toCents(row.normalizedPriceCents),
      quantity: Number(row.quantity),
      transactionId: row.sourceTransactionId,
      transactionDescription: row.sourceTransaction?.description ?? null,
    }));

    const names = new Map(points.map((point) => [point.merchantId, point.merchantName]));

    return {
      points,
      byMerchant: compareMerchantPrices(points, toIsoDate(new Date())).map((summary) => ({
        ...summary,
        merchantName: names.get(summary.merchantId) ?? null,
      })),
      comparableWindowDays: COMPARABLE_WINDOW_DAYS,
    };
  }

  /**
   * Merges a duplicate into the product that stays.
   *
   * The target keeps its label, unit and size; it takes over the source's items, whose
   * normalized prices are recomputed with the target's own size. The source's label and
   * other names become the target's: without that, the next entry of the old spelling
   * would immediately recreate the duplicate just removed.
   *
   * Items keep their frozen label: history shows what was recorded, not what the
   * catalogue has made of it since.
   */
  async merge(sourceId: string, intoId: string): Promise<Product> {
    if (sourceId === intoId) {
      throw LedgerErrors.unprocessable('A product cannot be merged with itself.');
    }

    await this.prisma.client.$transaction(async (tx) => {
      const source = await tx.product.findFirst({
        where: { id: sourceId },
        select: { canonicalLabel: true, brand: true, defaultCategoryId: true },
      });
      if (!source) {
        throw LedgerErrors.notFound(`Product ${sourceId} not found`);
      }

      const target = await tx.product.findFirst({
        where: { id: intoId },
        select: { brand: true, defaultCategoryId: true },
      });
      if (!target) {
        throw LedgerErrors.notFound(`Product ${intoId} not found`);
      }

      const touched = await tx.receiptItem.findMany({
        where: { productId: sourceId },
        select: { transactionId: true },
        distinct: ['transactionId'],
      });

      const { count } = await tx.receiptItem.updateMany({
        where: { productId: sourceId },
        data: { productId: intoId },
      });

      await tx.productAlias.updateMany({
        where: { productId: sourceId },
        data: { productId: intoId },
      });
      await this.rememberAlias(tx, intoId, source.canonicalLabel, Math.max(count, 1));

      // What the target does not know, the source teaches it — never the other way
      // round.
      const fillBrand = !target.brand && source.brand;
      const fillCategory = !target.defaultCategoryId && source.defaultCategoryId;
      if (fillBrand || fillCategory) {
        await tx.product.update({
          where: { id: intoId },
          data: {
            ...(fillBrand ? { brand: source.brand } : {}),
            ...(fillCategory ? { defaultCategoryId: source.defaultCategoryId } : {}),
          },
        });
      }

      for (const { transactionId } of touched) {
        await this.observations.syncTransaction(transactionId, tx);
      }

      await tx.product.delete({ where: { id: sourceId } });
    });

    return this.get(intoId);
  }

  /**
   * Records another name for the product, or reattaches it if it already designated a
   * merged duplicate.
   */
  private async rememberAlias(
    tx: ScopedDb,
    productId: string,
    rawLabel: string,
    occurrences = 1,
  ): Promise<void> {
    const normalizedLabel = normalizeProductLabel(rawLabel);
    if (!normalizedLabel) {
      return;
    }

    await tx.productAlias.upsert({
      where: { tenantId_normalizedLabel: { tenantId: this.prisma.tenantId, normalizedLabel } },
      update: { productId },
      create: {
        tenantId: this.prisma.tenantId,
        productId,
        rawLabel,
        normalizedLabel,
        occurrences,
      },
    });
  }

  /**
   * A label already held as another name of a product cannot name a second one:
   * recording that label would no longer know which to pick.
   */
  private async assertNotAlias(
    label: string,
    normalizedLabel: string,
    productId?: string,
  ): Promise<void> {
    const alias = await this.prisma.client.productAlias.findFirst({
      where: { normalizedLabel },
      select: { productId: true, product: { select: { canonicalLabel: true } } },
    });

    if (alias && alias.productId !== productId) {
      throw LedgerErrors.conflict(
        `"${label}" is already another name of "${alias.product.canonicalLabel}".`,
      );
    }
  }

  private async requireProduct(id: string): Promise<ProductRow> {
    const row = await this.prisma.client.product.findFirst({
      where: { id },
      select: PRODUCT_SELECT,
    });

    if (!row) {
      throw LedgerErrors.notFound(`Product ${id} not found`);
    }

    return row;
  }

  private requireNormalized(label: string): string {
    const normalized = normalizeProductLabel(label);
    if (!normalized) {
      throw LedgerErrors.unprocessable(`Product label without any letter or digit: "${label}"`);
    }
    return normalized;
  }

  /**
   * The `defaultCategoryId` FK does not carry the household: this is where it is
   * checked.
   */
  private async assertExpenseCategory(categoryId: string | null | undefined): Promise<void> {
    if (!categoryId) {
      return;
    }

    const category = await this.prisma.client.account.findFirst({
      where: { id: categoryId, kind: 'EXPENSE' },
      select: { id: true },
    });

    if (!category) {
      throw LedgerErrors.notFound(`Expense category ${categoryId} not found in this household.`);
    }
  }

  /** Number of purchases and last price, read from the history rather than recomputed. */
  private async withStats(rows: ProductRow[]): Promise<Product[]> {
    if (rows.length === 0) {
      return [];
    }

    const ids = rows.map((row) => row.id);

    const [counts, latest] = await Promise.all([
      this.prisma.client.priceObservation.groupBy({
        by: ['productId'],
        where: { productId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.client.priceObservation.findMany({
        where: { productId: { in: ids } },
        orderBy: [{ productId: 'asc' }, { observedAt: 'desc' }],
        distinct: ['productId'],
        select: {
          productId: true,
          observedAt: true,
          unitPriceCents: true,
          normalizedPriceCents: true,
        },
      }),
    ]);

    const countById = new Map(counts.map((entry) => [entry.productId, entry._count._all]));
    const latestById = new Map(latest.map((entry) => [entry.productId, entry]));

    return rows.map((row) => {
      const last = latestById.get(row.id);

      return {
        ...toProductSummary(row),
        defaultCategoryId: row.defaultCategoryId,
        purchaseCount: countById.get(row.id) ?? 0,
        lastPurchase: last
          ? {
              observedAt: toIsoDate(last.observedAt),
              unitPriceCents: toCents(last.unitPriceCents),
              normalizedPriceCents:
                last.normalizedPriceCents === null ? null : toCents(last.normalizedPriceCents),
            }
          : null,
      };
    });
  }
}
