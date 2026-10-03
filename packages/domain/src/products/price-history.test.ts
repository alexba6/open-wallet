import { describe, expect, it } from 'vitest';
import { COMPARABLE_WINDOW_DAYS, compareMerchantPrices } from './price-history.js';

const TODAY = '2026-09-14';

describe('compareMerchantPrices', () => {
  it('summarizes each store: number of purchases, last price, lowest price', () => {
    const [carrefour] = compareMerchantPrices(
      [
        { observedAt: '2026-06-02', merchantId: 'carrefour', normalizedPriceCents: 99 },
        { observedAt: '2026-09-01', merchantId: 'carrefour', normalizedPriceCents: 129 },
        { observedAt: '2026-07-15', merchantId: 'carrefour', normalizedPriceCents: 115 },
      ],
      TODAY,
    );

    expect(carrefour).toMatchObject({
      purchaseCount: 3,
      lastObservedAt: '2026-09-01',
      lastNormalizedPriceCents: 129,
      minNormalizedPriceCents: 99,
      stale: false,
    });
  });

  it('designates the cheapest at its last price, not at the lowest price ever seen', () => {
    const summaries = compareMerchantPrices(
      [
        // Carrefour was very cheap once, but no longer is.
        { observedAt: '2026-07-01', merchantId: 'carrefour', normalizedPriceCents: 80 },
        { observedAt: '2026-09-10', merchantId: 'carrefour', normalizedPriceCents: 130 },
        { observedAt: '2026-09-05', merchantId: 'lidl', normalizedPriceCents: 110 },
      ],
      TODAY,
    );

    expect(summaries.map((summary) => [summary.merchantId, summary.cheapest])).toEqual([
      ['lidl', true],
      ['carrefour', false],
    ]);
  });

  it('leaves out of the comparison a store whose last price is too old', () => {
    const old = new Date(
      Date.parse(`${TODAY}T00:00:00Z`) - (COMPARABLE_WINDOW_DAYS + 1) * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);

    const summaries = compareMerchantPrices(
      [
        { observedAt: old, merchantId: 'biocoop', normalizedPriceCents: 50 },
        { observedAt: '2026-09-01', merchantId: 'carrefour', normalizedPriceCents: 120 },
        { observedAt: '2026-09-02', merchantId: 'lidl', normalizedPriceCents: 100 },
      ],
      TODAY,
    );

    const biocoop = summaries.find((summary) => summary.merchantId === 'biocoop');
    expect(biocoop).toMatchObject({ stale: true, cheapest: false });
    expect(summaries.find((summary) => summary.cheapest)?.merchantId).toBe('lidl');
    // Old prices come after comparable ones.
    expect(summaries.at(-1)?.merchantId).toBe('biocoop');
  });

  it('designates no store when only one is in the running', () => {
    const summaries = compareMerchantPrices(
      [
        { observedAt: '2026-09-01', merchantId: 'carrefour', normalizedPriceCents: 120 },
        // Without a store: displayed, but does not compete.
        { observedAt: '2026-09-03', merchantId: null, normalizedPriceCents: 90 },
      ],
      TODAY,
    );

    expect(summaries.every((summary) => !summary.cheapest)).toBe(true);
    expect(summaries).toHaveLength(2);
  });

  it('flags every store in a tie', () => {
    const summaries = compareMerchantPrices(
      [
        { observedAt: '2026-09-01', merchantId: 'carrefour', normalizedPriceCents: 100 },
        { observedAt: '2026-09-02', merchantId: 'intermarche', normalizedPriceCents: 100 },
        { observedAt: '2026-09-03', merchantId: 'biocoop', normalizedPriceCents: 140 },
      ],
      TODAY,
    );

    expect(
      summaries.filter((summary) => summary.cheapest).map((summary) => summary.merchantId),
    ).toEqual(['carrefour', 'intermarche']);
  });

  it('returns nothing for a product never purchased', () => {
    expect(compareMerchantPrices([], TODAY)).toEqual([]);
  });
});
