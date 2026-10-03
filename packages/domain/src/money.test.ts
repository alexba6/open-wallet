import { describe, expect, it } from 'vitest';
import {
  addCents,
  allocateCents,
  applyBasisPoints,
  formatCents,
  InvalidAmountError,
  parseAmountToCents,
} from './money';

describe('addCents', () => {
  it('adds up without drift', () => {
    expect(addCents(4590, -4590)).toBe(0);
    expect(addCents(1, 2, 3)).toBe(6);
  });

  it('refuses a non-integer amount', () => {
    expect(() => addCents(45.9)).toThrow(InvalidAmountError);
  });
});

describe('allocateCents', () => {
  it('allocates without losing a cent', () => {
    expect(allocateCents(1000, 3)).toEqual([334, 333, 333]);
    expect(addCents(...allocateCents(1000, 3))).toBe(1000);
  });

  it('keeps the sign of negative amounts', () => {
    expect(allocateCents(-1000, 3)).toEqual([-334, -333, -333]);
    expect(addCents(...allocateCents(-1000, 3))).toBe(-1000);
  });

  it('handles a single part', () => {
    expect(allocateCents(4590, 1)).toEqual([4590]);
  });
});

describe('applyBasisPoints', () => {
  it('applies a rate and rounds to the cent', () => {
    expect(applyBasisPoints(10_000, 2000)).toBe(2000); // 20 % de 100 €
    expect(applyBasisPoints(333, 1000)).toBe(33); // 10 % de 3,33 €
  });

  it('rounds symmetrically around zero', () => {
    expect(applyBasisPoints(-333, 1000)).toBe(-33);
  });
});

describe('parseAmountToCents', () => {
  it('accepts both comma and point as the decimal separator', () => {
    expect(parseAmountToCents('45,90')).toBe(4590);
    expect(parseAmountToCents('45.90')).toBe(4590);
    expect(parseAmountToCents('1 234,56')).toBe(123_456);
    expect(parseAmountToCents('12')).toBe(1200);
    expect(parseAmountToCents('0,05')).toBe(5);
  });

  it('handles negative amounts', () => {
    expect(parseAmountToCents('-45,90')).toBe(-4590);
  });

  it('refuses more than two decimals', () => {
    expect(() => parseAmountToCents('45,901')).toThrow(InvalidAmountError);
  });

  it('refuses non-numeric input', () => {
    expect(() => parseAmountToCents('forty-five')).toThrow(InvalidAmountError);
  });
});

describe('formatCents', () => {
  it('formats in euros', () => {
    // Intl output for en-GB: symbol first, comma as thousands separator.
    expect(formatCents(4590).replace(/ | /g, ' ')).toBe('€45.90');
  });
});
