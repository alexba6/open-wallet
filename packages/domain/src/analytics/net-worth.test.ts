import { describe, expect, it } from 'vitest';
import { computeNetWorth } from './net-worth.js';

describe('computeNetWorth', () => {
  it('adds up assets and liabilities, debt staying negative', () => {
    const result = computeNetWorth([
      { kind: 'ASSET', balanceCents: 452_000 },
      { kind: 'ASSET', balanceCents: 620_000 },
      { kind: 'LIABILITY', balanceCents: -14_146 },
    ]);

    expect(result).toEqual({
      assetsCents: 1_072_000,
      liabilitiesCents: -14_146,
      netCents: 1_057_854,
    });
  });

  it('excludes accounts flagged excludeFromNetWorth', () => {
    const result = computeNetWorth([
      { kind: 'ASSET', balanceCents: 100_000 },
      { kind: 'ASSET', balanceCents: 5_000, excludeFromNetWorth: true },
    ]);

    expect(result.assetsCents).toBe(100_000);
  });

  it('a household without accounts has zero net worth', () => {
    expect(computeNetWorth([])).toEqual({ assetsCents: 0, liabilitiesCents: 0, netCents: 0 });
  });

  it('rejects a balance outside the representable range', () => {
    expect(() =>
      computeNetWorth([{ kind: 'ASSET', balanceCents: Number.MAX_SAFE_INTEGER + 1 }]),
    ).toThrow();
  });
});
