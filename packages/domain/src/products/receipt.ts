import { assertCents } from '../money.js';

/** Mirror of the Prisma `ProductUnit` enum — the domain does not depend on the database. */
export type ProductUnit = 'UNIT' | 'KILOGRAM' | 'GRAM' | 'LITER' | 'MILLILITER';

export class ReceiptItemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReceiptItemError';
  }
}

/** Quantities are stored as `Decimal(12, 3)`: computations use integer thousandths. */
const MILLI = 1000;
export const MAX_QUANTITY = 999_999;

/** Brings a fine unit back to the comparison unit: g → kg, mL → L. */
const TO_COMPARISON_UNIT: Record<ProductUnit, number> = {
  UNIT: 1,
  KILOGRAM: 1,
  LITER: 1,
  GRAM: 1000,
  MILLILITER: 1000,
};

function toMilli(quantity: number, what: string): number {
  if (!Number.isFinite(quantity)) {
    throw new ReceiptItemError(`${what} unreadable: ${quantity}`);
  }

  const milli = Math.round(quantity * MILLI);
  // 0.45 × 1000 is 450.00000000000006 in floating point: that noise is tolerated, not a
  // real fourth decimal.
  if (Math.abs(quantity * MILLI - milli) > 1e-6) {
    throw new ReceiptItemError(`${what}: three decimals at most (${quantity}).`);
  }
  if (milli <= 0) {
    throw new ReceiptItemError(`${what}: must be strictly positive (${quantity}).`);
  }
  if (quantity > MAX_QUANTITY) {
    throw new ReceiptItemError(`${what} out of bounds: ${quantity}.`);
  }

  return milli;
}

/**
 * Matching key of a product: "Coca-Cola Zéro 1,5L" and "coca cola zero 1.5l" designate
 * the same item.
 */
export function normalizeProductLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Input with either decimal separator: "2", "0,450", "1.5". */
export function parseQuantity(input: string): number {
  const normalized = input.trim().replace(/\s/g, '').replace(',', '.');

  if (!/^\d+(\.\d{1,3})?$/.test(normalized)) {
    throw new ReceiptItemError(`Unreadable quantity: "${input}"`);
  }

  const value = Number(normalized);
  toMilli(value, 'Quantity');
  return value;
}

export interface ReceiptLine {
  quantity: number;
  unitPriceCents: number;
  discountCents?: number;
}

/**
 * Amount actually paid for a line: quantity × unit price, rounded to the cent, minus
 * the discount.
 *
 * The discount stays apart from the unit price: the displayed price is what is followed
 * over time, a promotion must not pass for a price drop.
 */
export function receiptLineTotalCents({
  quantity,
  unitPriceCents,
  discountCents = 0,
}: ReceiptLine): number {
  assertCents(unitPriceCents);
  assertCents(discountCents);

  if (unitPriceCents < 0) {
    throw new ReceiptItemError('The unit price cannot be negative.');
  }
  if (discountCents < 0) {
    throw new ReceiptItemError('The discount cannot be negative.');
  }

  const scaled = toMilli(quantity, 'Quantity') * unitPriceCents;
  if (!Number.isSafeInteger(scaled)) {
    throw new ReceiptItemError('Line amount out of bounds.');
  }

  const gross = Math.round(scaled / MILLI);
  if (discountCents > gross) {
    throw new ReceiptItemError('The discount exceeds the line amount.');
  }

  return gross - discountCents;
}

/**
 * Price brought back to the comparison unit (€/kg, €/L or €/unit) — the only reliable
 * comparison: without it, a family pack passes for an increase.
 *
 * `referenceQuantity` is the size of one unit sold, in `unit`: 1.5 for a 1.5 L bottle,
 * 500 for a 500 g pack, 6 for a box of six eggs. When missing, the product is sold by
 * the unit of measure itself — tomatoes by the kilo — and the unit price is already the
 * comparable price.
 */
export function normalizedUnitPriceCents({
  unitPriceCents,
  unit,
  referenceQuantity,
}: {
  unitPriceCents: number;
  unit: ProductUnit;
  referenceQuantity: number | null | undefined;
}): number {
  assertCents(unitPriceCents);

  const contentMilli =
    referenceQuantity === null || referenceQuantity === undefined
      ? MILLI
      : toMilli(referenceQuantity, 'Size');

  return Math.round((unitPriceCents * TO_COMPARISON_UNIT[unit] * MILLI) / contentMilli);
}
