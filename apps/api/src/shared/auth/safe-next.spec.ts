import { describe, expect, it } from 'vitest';
import { safeNext } from './safe-next.js';

describe('safeNext', () => {
  it('accepts an internal path', () => {
    expect(safeNext('/transactions')).toBe('/transactions');
    expect(safeNext('/budgets?period=2026-08')).toBe('/budgets?period=2026-08');
  });

  it('refuses an absolute URL', () => {
    expect(safeNext('https://example.invalid/phishing')).toBe('/');
    expect(safeNext('http://example.invalid')).toBe('/');
  });

  it('refuses protocol-relative paths', () => {
    expect(safeNext('//example.invalid')).toBe('/');
    expect(safeNext('/\\example.invalid')).toBe('/');
  });

  it('refuses a header injection attempt', () => {
    expect(safeNext('/ok\r\nSet-Cookie: sid=vole')).toBe('/');
  });

  it('falls back to the root for any unexpected value', () => {
    expect(safeNext(undefined)).toBe('/');
    expect(safeNext(42)).toBe('/');
    expect(safeNext('transactions')).toBe('/');
  });
});
