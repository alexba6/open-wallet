import { describe, expect, it } from 'vitest';
import {
  normalizedUnitPriceCents,
  normalizeProductLabel,
  parseQuantity,
  ReceiptItemError,
  receiptLineTotalCents,
} from './receipt.js';

describe('normalizeProductLabel', () => {
  it('matches regardless of case, accents and punctuation', () => {
    expect(normalizeProductLabel('Coca-Cola Zéro 1,5L')).toBe('coca cola zero 1 5l');
    expect(normalizeProductLabel('  coca cola ZERO 1.5l ')).toBe('coca cola zero 1 5l');
  });

  it('returns an empty string for a label without any letter or digit', () => {
    expect(normalizeProductLabel('— !')).toBe('');
  });
});

describe('parseQuantity', () => {
  it('reads both decimal separators', () => {
    expect(parseQuantity('2')).toBe(2);
    expect(parseQuantity('0,450')).toBe(0.45);
    expect(parseQuantity(' 1.5 ')).toBe(1.5);
  });

  it('refuses a fourth decimal, a zero and a negative', () => {
    expect(() => parseQuantity('1,2345')).toThrow(ReceiptItemError);
    expect(() => parseQuantity('0')).toThrow(/strictly positive/);
    expect(() => parseQuantity('-1')).toThrow(ReceiptItemError);
    expect(() => parseQuantity('two')).toThrow(/Unreadable/);
  });
});

describe('receiptLineTotalCents', () => {
  it('multiplies quantity and unit price', () => {
    expect(receiptLineTotalCents({ quantity: 2, unitPriceCents: 99 })).toBe(198);
  });

  it('rounds a loose weighing to the cent', () => {
    // 0.457 kg at €2.99/kg = 1.36643 € → €1.37
    expect(receiptLineTotalCents({ quantity: 0.457, unitPriceCents: 299 })).toBe(137);
  });

  it('withstands the floating-point noise of decimal quantities', () => {
    expect(receiptLineTotalCents({ quantity: 0.45, unitPriceCents: 1000 })).toBe(450);
  });

  it('deducts the discount from the line amount', () => {
    expect(receiptLineTotalCents({ quantity: 3, unitPriceCents: 250, discountCents: 250 })).toBe(
      500,
    );
  });

  it('refuses a discount larger than the line amount', () => {
    expect(() =>
      receiptLineTotalCents({ quantity: 1, unitPriceCents: 100, discountCents: 101 }),
    ).toThrow(/discount exceeds/);
  });

  it('refuses a negative price or a non-integer amount', () => {
    expect(() => receiptLineTotalCents({ quantity: 1, unitPriceCents: -1 })).toThrow(
      ReceiptItemError,
    );
    expect(() => receiptLineTotalCents({ quantity: 1, unitPriceCents: 1.5 })).toThrow();
  });
});

describe('normalizedUnitPriceCents', () => {
  it('brings a 1.5 L bottle back to a price per litre', () => {
    expect(
      normalizedUnitPriceCents({ unitPriceCents: 189, unit: 'LITER', referenceQuantity: 1.5 }),
    ).toBe(126);
  });

  it('converts grams and millilitres to kilos and litres', () => {
    expect(
      normalizedUnitPriceCents({ unitPriceCents: 120, unit: 'GRAM', referenceQuantity: 500 }),
    ).toBe(240);
    expect(
      normalizedUnitPriceCents({ unitPriceCents: 150, unit: 'MILLILITER', referenceQuantity: 330 }),
    ).toBe(455);
  });

  it('brings a box back to the price per piece', () => {
    expect(
      normalizedUnitPriceCents({ unitPriceCents: 330, unit: 'UNIT', referenceQuantity: 6 }),
    ).toBe(55);
  });

  it('keeps the price as is for a product sold by weight, without a size', () => {
    expect(
      normalizedUnitPriceCents({ unitPriceCents: 299, unit: 'KILOGRAM', referenceQuantity: null }),
    ).toBe(299);
  });

  it('tells a family pack from a real increase', () => {
    const small = normalizedUnitPriceCents({
      unitPriceCents: 250,
      unit: 'GRAM',
      referenceQuantity: 500,
    });
    const family = normalizedUnitPriceCents({
      unitPriceCents: 450,
      unit: 'GRAM',
      referenceQuantity: 1000,
    });

    expect(family).toBeLessThan(small);
  });
});
