import type { ProductSummary } from '@open-wallet/contracts';
import { Prisma } from '@open-wallet/db';
import { LedgerErrors } from '../../shared/orpc/errors.js';

export const PRODUCT_SUMMARY_SELECT = {
  id: true,
  canonicalLabel: true,
  brand: true,
  unit: true,
  referenceQuantity: true,
} as const satisfies Prisma.ProductSelect;

type ProductSummaryRow = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SUMMARY_SELECT }>;

/**
 * `Decimal` in the database, `number` on the wire: three decimals fit in a double
 * without loss.
 */
export function toProductSummary(row: ProductSummaryRow): ProductSummary {
  return {
    id: row.id,
    canonicalLabel: row.canonicalLabel,
    brand: row.brand,
    unit: row.unit,
    referenceQuantity: row.referenceQuantity === null ? null : Number(row.referenceQuantity),
  };
}

/**
 * Translates the violation of `products_tenantId_normalizedLabel_key` into a 409.
 *
 * Two simultaneous entries of the same new label cannot be caught by a prior read: the
 * unique constraint settles it, and it deserves better than a 500.
 */
export async function guardDuplicateLabel<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw LedgerErrors.conflict('A product with this label already exists in this household.');
    }
    throw error;
  }
}
