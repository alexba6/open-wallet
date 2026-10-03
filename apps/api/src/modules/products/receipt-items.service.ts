import { Injectable } from '@nestjs/common';
import type { ReceiptItem, ReceiptItemInput } from '@open-wallet/contracts';
import type { Prisma } from '@open-wallet/db';
import {
  InvalidAmountError,
  normalizeProductLabel,
  ReceiptItemError,
  receiptLineTotalCents,
} from '@open-wallet/domain';
import { toCents } from '../../shared/mapping/cents.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { PriceObservationsService, type ScopedDb } from './price-observations.service.js';
import {
  guardDuplicateLabel,
  PRODUCT_SUMMARY_SELECT,
  toProductSummary,
} from './product-mapping.js';

const ITEM_INCLUDE = {
  product: { select: PRODUCT_SUMMARY_SELECT },
} as const satisfies Prisma.ReceiptItemInclude;

type ItemRow = Prisma.ReceiptItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

interface ResolvedProduct {
  id: string;
  canonicalLabel: string;
}

/**
 * Items of an expense.
 *
 * They describe the transaction without ever touching the ledger: entries, splits and
 * balances know nothing about them. Hence no blocking check on Σ(items) = amount —
 * partially recording a large receipt is a legitimate use, which the screen flags
 * without forbidding.
 */
@Injectable()
export class ReceiptItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly observations: PriceObservationsService,
  ) {}

  async list(transactionId: string): Promise<ReceiptItem[]> {
    await this.requireTransaction(this.prisma.client, transactionId);
    return this.read(this.prisma.client, transactionId);
  }

  /** Replaces the whole list, in one SQL transaction — never a row touched up by hand. */
  async replace(transactionId: string, items: readonly ReceiptItemInput[]): Promise<ReceiptItem[]> {
    const totals = items.map((item, index) => this.lineTotal(item, index));

    return guardDuplicateLabel(() =>
      this.prisma.client.$transaction(async (tx) => {
        const transaction = await this.requireTransaction(tx, transactionId);

        if (transaction.kind !== 'EXPENSE') {
          throw LedgerErrors.unprocessable('Only an expense can carry items.');
        }

        const products = await this.resolveProducts(tx, items);

        await tx.receiptItem.deleteMany({ where: { transactionId } });

        if (items.length > 0) {
          await tx.receiptItem.createMany({
            data: items.map((item, index) => ({
              tenantId: this.prisma.tenantId,
              transactionId,
              productId: (products[index] as ResolvedProduct).id,
              lineIndex: index,
              rawLabel: (products[index] as ResolvedProduct).canonicalLabel,
              quantity: item.quantity,
              unitPriceCents: BigInt(item.unitPriceCents),
              discountCents: BigInt(item.discountCents),
              totalCents: BigInt(totals[index] as number),
            })),
          });
        }

        await this.observations.syncTransaction(transactionId, tx);
        return this.read(tx, transactionId);
      }),
    );
  }

  /** Computed here, never accepted from the caller: it is derived data. */
  private lineTotal(item: ReceiptItemInput, index: number): number {
    try {
      return receiptLineTotalCents(item);
    } catch (error) {
      if (error instanceof ReceiptItemError || error instanceof InvalidAmountError) {
        throw LedgerErrors.unprocessable(`Item ${index + 1}: ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * One product per item, in item order.
   *
   * Identifiers must belong to the household — the scoped client does not return the
   * others. Labels are matched by normalized form: "Dark Roast" entered twice on the
   * same receipt, or already known, does not create a duplicate.
   */
  private async resolveProducts(
    tx: ScopedDb,
    items: readonly ReceiptItemInput[],
  ): Promise<ResolvedProduct[]> {
    const ids = [...new Set(items.flatMap((item) => (item.productId ? [item.productId] : [])))];
    const byId = new Map<string, ResolvedProduct>();

    if (ids.length > 0) {
      const found = await tx.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, canonicalLabel: true },
      });
      for (const product of found) {
        byId.set(product.id, product);
      }
    }

    const missing = ids.find((id) => !byId.has(id));
    if (missing) {
      throw LedgerErrors.notFound(`Product ${missing} not found in this household.`);
    }

    const labels = new Map<string, string>();
    for (const item of items) {
      if (item.productLabel === undefined) {
        continue;
      }
      const normalized = normalizeProductLabel(item.productLabel);
      if (!normalized) {
        throw LedgerErrors.unprocessable(
          `Product label without any letter or digit: "${item.productLabel}"`,
        );
      }
      if (!labels.has(normalized)) {
        labels.set(normalized, item.productLabel);
      }
    }

    const byLabel = new Map<string, ResolvedProduct>();

    if (labels.size > 0) {
      const known = await tx.product.findMany({
        where: { normalizedLabel: { in: [...labels.keys()] } },
        select: { id: true, canonicalLabel: true, normalizedLabel: true },
      });
      for (const product of known) {
        byLabel.set(product.normalizedLabel, product);
      }

      // An old spelling — merged or renamed since — lands on its product instead of
      // recreating its duplicate.
      const unknown = [...labels.keys()].filter((normalizedLabel) => !byLabel.has(normalizedLabel));
      if (unknown.length > 0) {
        const aliases = await tx.productAlias.findMany({
          where: { normalizedLabel: { in: unknown } },
          select: {
            normalizedLabel: true,
            product: { select: { id: true, canonicalLabel: true } },
          },
        });

        for (const alias of aliases) {
          byLabel.set(alias.normalizedLabel, alias.product);
        }

        if (aliases.length > 0) {
          await tx.productAlias.updateMany({
            where: { normalizedLabel: { in: aliases.map((alias) => alias.normalizedLabel) } },
            data: { occurrences: { increment: 1 } },
          });
        }
      }

      for (const [normalizedLabel, label] of labels) {
        if (!byLabel.has(normalizedLabel)) {
          const created = await tx.product.create({
            data: { tenantId: this.prisma.tenantId, canonicalLabel: label, normalizedLabel },
            select: { id: true, canonicalLabel: true },
          });
          byLabel.set(normalizedLabel, created);
        }
      }
    }

    return items.map((item) => {
      const product = item.productId
        ? byId.get(item.productId)
        : byLabel.get(normalizeProductLabel(item.productLabel ?? ''));

      if (!product) {
        throw new Error('Product unresolved after matching.');
      }
      return product;
    });
  }

  private async requireTransaction(
    db: ScopedDb,
    transactionId: string,
  ): Promise<{ id: string; kind: string }> {
    const transaction = await db.transaction.findFirst({
      where: { id: transactionId },
      select: { id: true, kind: true },
    });

    if (!transaction) {
      throw LedgerErrors.notFound(`Transaction ${transactionId} not found`);
    }

    return transaction;
  }

  private async read(db: ScopedDb, transactionId: string): Promise<ReceiptItem[]> {
    const rows = await db.receiptItem.findMany({
      where: { transactionId },
      include: ITEM_INCLUDE,
      orderBy: { lineIndex: 'asc' },
    });

    return rows.map((row) => this.toDto(row));
  }

  private toDto(row: ItemRow): ReceiptItem {
    return {
      id: row.id,
      lineIndex: row.lineIndex,
      productId: row.productId,
      rawLabel: row.rawLabel,
      quantity: Number(row.quantity),
      unitPriceCents: toCents(row.unitPriceCents),
      discountCents: toCents(row.discountCents),
      totalCents: toCents(row.totalCents),
      product: row.product ? toProductSummary(row.product) : null,
    };
  }
}
