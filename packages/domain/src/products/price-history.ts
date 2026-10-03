/**
 * Beyond this age, a price no longer compares with today's.
 *
 * Same window as the "cheaper elsewhere" alert: the product page and the alert must
 * never designate two different stores.
 */
export const COMPARABLE_WINDOW_DAYS = 90;

export interface PriceSample {
  /** Purchase date, `YYYY-MM-DD`. */
  observedAt: string;
  merchantId: string | null;
  /** Price per kg, per L or per unit. */
  normalizedPriceCents: number | null;
}

export interface MerchantPriceSummary {
  merchantId: string | null;
  purchaseCount: number;
  lastObservedAt: string;
  lastNormalizedPriceCents: number | null;
  minNormalizedPriceCents: number | null;
  /** Last purchase outside the comparison window. */
  stale: boolean;
  /** Cheapest at its last price, among at least two recent stores. */
  cheapest: boolean;
}

const DAY_MS = 86_400_000;

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * The most recent; on the same date, the cheapest — two visits on the same day cannot
 * be told apart any better.
 */
function isMoreRecent(candidate: PriceSample, current: PriceSample): boolean {
  if (candidate.observedAt !== current.observedAt) {
    return candidate.observedAt > current.observedAt;
  }
  return (
    candidate.normalizedPriceCents !== null &&
    (current.normalizedPriceCents === null ||
      candidate.normalizedPriceCents < current.normalizedPriceCents)
  );
}

/**
 * Where is this product cheapest?
 *
 * The **last** price of each store is compared, not its minimum: a knockdown price from
 * a year ago does not say where to buy today. For the same reason, a store whose last
 * visit falls outside the window stays displayed but does not enter the comparison. And
 * "the cheapest" only makes sense between two stores at least: alone in the running,
 * none is.
 *
 * Sort: comparable stores first, from cheapest to most expensive; then old prices, from
 * most recent to oldest.
 */
export function compareMerchantPrices(
  samples: readonly PriceSample[],
  today: string,
): MerchantPriceSummary[] {
  const groups = new Map<string | null, PriceSample[]>();
  for (const sample of samples) {
    const group = groups.get(sample.merchantId);
    if (group) {
      group.push(sample);
    } else {
      groups.set(sample.merchantId, [sample]);
    }
  }

  const summaries: MerchantPriceSummary[] = [];

  for (const [merchantId, rows] of groups) {
    let last = rows[0];
    if (!last) {
      continue;
    }
    for (const row of rows) {
      if (isMoreRecent(row, last)) {
        last = row;
      }
    }

    const prices = rows.flatMap((row) =>
      row.normalizedPriceCents === null ? [] : [row.normalizedPriceCents],
    );

    summaries.push({
      merchantId,
      purchaseCount: rows.length,
      lastObservedAt: last.observedAt,
      lastNormalizedPriceCents: last.normalizedPriceCents,
      minNormalizedPriceCents: prices.length > 0 ? Math.min(...prices) : null,
      stale: daysBetween(last.observedAt, today) > COMPARABLE_WINDOW_DAYS,
      cheapest: false,
    });
  }

  // A purchase without a store does not say where to go: it does not compete.
  const comparable = summaries.filter(
    (summary) =>
      summary.merchantId !== null && !summary.stale && summary.lastNormalizedPriceCents !== null,
  );

  if (comparable.length >= 2) {
    const best = Math.min(
      ...comparable.map((summary) => summary.lastNormalizedPriceCents as number),
    );
    for (const summary of comparable) {
      summary.cheapest = summary.lastNormalizedPriceCents === best;
    }
  }

  return summaries.sort((a, b) => {
    if (a.stale !== b.stale) {
      return a.stale ? 1 : -1;
    }
    if (a.stale) {
      return b.lastObservedAt.localeCompare(a.lastObservedAt);
    }
    if (a.lastNormalizedPriceCents === null || b.lastNormalizedPriceCents === null) {
      return a.lastNormalizedPriceCents === null ? 1 : -1;
    }
    return a.lastNormalizedPriceCents - b.lastNormalizedPriceCents;
  });
}
