'use client';

import type { PricePoint, ProductUnit } from '@open-wallet/contracts';
import { type ChartConfig, ChartContainer, ChartTooltip } from '@open-wallet/ui/components/chart';
import { CartesianGrid, Scatter, ScatterChart, XAxis, YAxis } from 'recharts';
import { formatCents, formatIsoDate } from '@/lib/format';
import { comparisonSuffix, formatQuantity } from './format';

/**
 * One shape per store, in addition to the hue: the `--chart-*` ramp is monochrome,
 * colour alone would not be enough to tell them apart. `--chart-1`, too pale on a light
 * background for an isolated point, comes last.
 */
const SERIES = [
  { color: 'var(--chart-2)', shape: 'circle', glyph: '●' },
  { color: 'var(--chart-4)', shape: 'square', glyph: '■' },
  { color: 'var(--chart-3)', shape: 'triangle', glyph: '▲' },
  { color: 'var(--chart-5)', shape: 'diamond', glyph: '◆' },
  { color: 'var(--chart-1)', shape: 'star', glyph: '★' },
] as const;

const OTHERS = 'Other stores';
const NO_MERCHANT = 'No store';
const DAY_MS = 86_400_000;

/** "Apr 25": a product's history often covers more than a year. */
const MONTH_LABEL = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: '2-digit',
  timeZone: 'UTC',
});

/** Beyond this, date labels no longer fit side by side on a phone. */
const MAX_TICKS = 6;

/**
 * Ticks of the time axis.
 *
 * On the first of the month, one month out of N — aligned on the calendar (January,
 * April, July…) so that labels do not slide from one product to another. A period too
 * short to contain two month starts is graduated with a few spread-out dates.
 */
function timeTicks(from: number, to: number): { ticks: number[]; monthly: boolean } {
  const start = new Date(from);
  const months: number[] = [];
  for (let offset = 1; ; offset += 1) {
    const tick = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + offset, 1);
    if (tick > to) {
      break;
    }
    months.push(tick);
  }

  if (months.length >= 2) {
    const step = Math.ceil(months.length / MAX_TICKS);
    const aligned =
      step === 1 ? months : months.filter((tick) => new Date(tick).getUTCMonth() % step === 0);
    return {
      ticks: aligned.length >= 2 ? aligned : months.filter((_, index) => index % step === 0),
      monthly: true,
    };
  }

  const count = 4;
  return {
    ticks: Array.from(
      { length: count },
      (_, index) => from + ((to - from) * (index + 0.5)) / count,
    ),
    monthly: false,
  };
}

interface Datum {
  x: number;
  y: number;
  observedAt: string;
  merchant: string;
  quantity: number;
  unitPriceCents: number;
}

/**
 * The price of a product over time, one scatter per store.
 *
 * Points rather than a line: joining a purchase at Lidl to the next at Biocoop would
 * draw an "increase" that is only a change of store. The axis carries the comparable
 * price (per kg, per L, per unit) — without it, a family pack would pass for a price
 * drop.
 */
export function PriceHistoryChart({ points, unit }: { points: PricePoint[]; unit: ProductUnit }) {
  // A single purchase without a comparable price, and the axis would mix € per unit
  // with €/L.
  const comparable = points.every((point) => point.normalizedPriceCents !== null);
  const suffix = comparable ? comparisonSuffix(unit) : '';

  const counts = new Map<string, number>();
  for (const point of points) {
    const name = point.merchantName ?? NO_MERCHANT;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  // The most visited stores first; beyond five, shapes and hues can no longer be told
  // apart and the others are grouped.
  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);
  const names =
    ranked.length > SERIES.length ? [...ranked.slice(0, SERIES.length - 1), OTHERS] : ranked;

  const series = names.map((name, index) => ({
    key: `s${index}`,
    name,
    ...(SERIES[index] as (typeof SERIES)[number]),
    data: [] as Datum[],
  }));
  const byName = new Map(series.map((entry) => [entry.name, entry]));

  for (const point of points) {
    const merchant = point.merchantName ?? NO_MERCHANT;
    (byName.get(merchant) ?? byName.get(OTHERS))?.data.push({
      x: Date.parse(`${point.observedAt}T12:00:00.000Z`),
      y: comparable ? (point.normalizedPriceCents as number) : point.unitPriceCents,
      observedAt: point.observedAt,
      merchant,
      quantity: point.quantity,
      unitPriceCents: point.unitPriceCents,
    });
  }

  const xs = series.flatMap((entry) => entry.data.map((datum) => datum.x));
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  // A single purchase, or several on one day: the axis is widened, otherwise it has no
  // width.
  const pad = Math.max(DAY_MS * 7, (max - min) * 0.03);
  const domain: [number, number] = [min - pad, max + pad];
  const axis = timeTicks(domain[0], domain[1]);

  const config = Object.fromEntries(
    series.map((entry) => [entry.key, { label: entry.name, color: entry.color }]),
  ) satisfies ChartConfig;

  return (
    <div>
      <ChartContainer config={config} className="aspect-auto h-64 w-full">
        <ScatterChart margin={{ left: 0, right: 12, top: 12, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            type="number"
            dataKey="x"
            domain={domain}
            // Imposed ticks: left to itself, a scatter chart graduates the axis at
            // every purchase, and the dates overlap.
            ticks={axis.ticks}
            // Safety net on a narrow screen: labels that would touch are hidden, the
            // first and last remain.
            interval="preserveStartEnd"
            minTickGap={16}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tickFormatter={(value: number) =>
              axis.monthly
                ? MONTH_LABEL.format(value)
                : formatIsoDate(new Date(value).toISOString().slice(0, 10))
            }
          />
          <YAxis
            type="number"
            dataKey="y"
            domain={['auto', 'auto']}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            width={64}
            tickFormatter={(value: number) => formatCents(value)}
          />
          <ChartTooltip cursor={false} content={<PriceTooltip suffix={suffix} />} />
          {series.map((entry) => (
            <Scatter
              key={entry.key}
              name={entry.name}
              data={entry.data}
              fill={entry.color}
              shape={entry.shape}
              isAnimationActive={false}
            />
          ))}
        </ScatterChart>
      </ChartContainer>

      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
        {series.map((entry) => (
          <li key={entry.key} className="flex items-center gap-1.5">
            <span aria-hidden style={{ color: entry.color }}>
              {entry.glyph}
            </span>
            {entry.name}
          </li>
        ))}
      </ul>

      {!comparable && (
        <p className="mt-2 text-muted-foreground text-xs">
          Displayed prices: some purchases have no comparable price, so the axis cannot bring them
          back to the kilo or the litre.
        </p>
      )}
    </div>
  );
}

function PriceTooltip({
  active,
  payload,
  suffix,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: unknown }>;
  suffix: string;
}) {
  const datum = active ? (payload?.[0]?.payload as Datum | undefined) : undefined;
  if (!datum) {
    return null;
  }

  return (
    <div className="grid min-w-40 gap-0.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <p className="font-medium">{datum.merchant}</p>
      <p className="text-muted-foreground">{formatIsoDate(datum.observedAt, 'full')}</p>
      <p className="font-medium tabular-nums">
        {formatCents(datum.y)}
        {suffix}
      </p>
      {suffix && (
        <p className="text-muted-foreground tabular-nums">
          {formatCents(datum.unitPriceCents)} displayed
          {datum.quantity !== 1 && ` · quantity ${formatQuantity(datum.quantity)}`}
        </p>
      )}
    </div>
  );
}
