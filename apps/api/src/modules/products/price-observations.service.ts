import { Injectable } from '@nestjs/common';
import { normalizedUnitPriceCents } from '@open-wallet/domain';
import { toCents } from '../../shared/mapping/cents.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

/** The scoped client, or an interactive transaction opened on it. */
export type ScopedDb = Parameters<Parameters<PrismaService['client']['$transaction']>[0]>[0];

/** Same statuses as those counting towards balances: a draft is not a purchase. */
const OBSERVED_STATUSES: ReadonlySet<string> = new Set(['POSTED', 'PENDING']);

/**
 * Price history, derived from items.
 *
 * Cached data just like balance snapshots: a row is never touched up, what a
 * transaction produces is deleted and rebuilt. Any change that affects an observed
 * price — its items, date, merchant, status, deletion — therefore goes through {@link
 * syncTransaction}.
 */
@Injectable()
export class PriceObservationsService {
  constructor(private readonly prisma: PrismaService) {}

  async syncTransaction(transactionId: string, db?: ScopedDb): Promise<void> {
    if (!db) {
      await this.prisma.client.$transaction((tx) => this.syncTransaction(transactionId, tx));
      return;
    }

    await db.priceObservation.deleteMany({ where: { sourceTransactionId: transactionId } });

    // The scoped client hides archived transactions: a deleted transaction comes out
    // absent here, so its history stays erased.
    const transaction = await db.transaction.findFirst({
      where: { id: transactionId },
      select: { kind: true, status: true, bookedAt: true, occurredAt: true, merchantId: true },
    });

    if (transaction?.kind !== 'EXPENSE' || !OBSERVED_STATUSES.has(transaction.status)) {
      return;
    }

    const items = await db.receiptItem.findMany({
      where: { transactionId },
      select: {
        productId: true,
        quantity: true,
        unitPriceCents: true,
        product: { select: { unit: true, referenceQuantity: true } },
      },
    });

    const data = items.flatMap((item) =>
      item.productId && item.product
        ? [
            {
              tenantId: this.prisma.tenantId,
              productId: item.productId,
              merchantId: transaction.merchantId,
              // The purchase date when known: a price is dated at the till, not at the
              // debit.
              observedAt: transaction.occurredAt ?? transaction.bookedAt,
              unitPriceCents: item.unitPriceCents,
              normalizedPriceCents: BigInt(
                normalizedUnitPriceCents({
                  unitPriceCents: toCents(item.unitPriceCents),
                  unit: item.product.unit,
                  referenceQuantity:
                    item.product.referenceQuantity === null
                      ? null
                      : Number(item.product.referenceQuantity),
                }),
              ),
              quantity: item.quantity,
              sourceTransactionId: transactionId,
            },
          ]
        : [],
    );

    if (data.length > 0) {
      await db.priceObservation.createMany({ data });
    }
  }

  /** A corrected size or unit changes the normalized price of all its purchases. */
  async syncProduct(productId: string, db: ScopedDb): Promise<void> {
    const sources = await db.priceObservation.findMany({
      where: { productId, sourceTransactionId: { not: null } },
      select: { sourceTransactionId: true },
      distinct: ['sourceTransactionId'],
    });

    for (const { sourceTransactionId } of sources) {
      if (sourceTransactionId) {
        await this.syncTransaction(sourceTransactionId, db);
      }
    }
  }
}
