import type { ProductUnit } from '@open-wallet/contracts';

export const UNIT_LABEL: Record<ProductUnit, string> = {
  UNIT: 'Unit',
  KILOGRAM: 'Kilogramme',
  GRAM: 'Gramme',
  LITER: 'Litre',
  MILLILITER: 'Millilitre',
};

const UNIT_SYMBOL: Record<ProductUnit, string> = {
  UNIT: '',
  KILOGRAM: 'kg',
  GRAM: 'g',
  LITER: 'L',
  MILLILITER: 'mL',
};

/** Unit of the comparable price: g and mL are compared per kilo and per litre. */
const COMPARISON_SUFFIX: Record<ProductUnit, string> = {
  UNIT: '/unit',
  KILOGRAM: '/kg',
  GRAM: '/kg',
  LITER: '/L',
  MILLILITER: '/L',
};

const QUANTITY = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 3 });

export function formatQuantity(value: number): string {
  return QUANTITY.format(value);
}

/** To put a value back into a field: no thousands separator. */
export function quantityToInput(value: number): string {
  return String(value);
}

export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** "1.5 L", "500 g", "× 6"; "per kg" for loose goods without a size. */
export function formatContent(unit: ProductUnit, referenceQuantity: number | null): string | null {
  if (referenceQuantity === null) {
    switch (unit) {
      case 'KILOGRAM':
        return 'per kg';
      case 'LITER':
        return 'per litre';
      case 'UNIT':
        return null;
      default:
        return `1 ${UNIT_SYMBOL[unit]}`;
    }
  }

  return unit === 'UNIT'
    ? `× ${formatQuantity(referenceQuantity)}`
    : `${formatQuantity(referenceQuantity)} ${UNIT_SYMBOL[unit]}`;
}

export function comparisonSuffix(unit: ProductUnit): string {
  return COMPARISON_SUFFIX[unit];
}
