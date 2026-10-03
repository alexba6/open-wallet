'use client';

import type { NetWorthPoint } from '@open-wallet/contracts';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@open-wallet/ui/components/chart';
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { formatCents, formatIsoDate } from '@/lib/format';

const config = {
  netCents: { label: 'Net worth', color: 'var(--chart-1)' },
} satisfies ChartConfig;

/** Compresses "€1,234.56" into "€1.2k" — an axis has no room for cents. */
function formatCompact(cents: number): string {
  const euros = cents / 100;
  if (Math.abs(euros) >= 1000) {
    return `€${(euros / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 })}k`;
  }
  return euros.toLocaleString('en-GB', { maximumFractionDigits: 0 });
}

export function NetWorthChart({ points }: { points: NetWorthPoint[] }) {
  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <AreaChart data={points} margin={{ left: 0, right: 12, top: 12, bottom: 0 }}>
        <defs>
          <linearGradient id="netWorthFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="var(--color-netCents)" stopOpacity={0.35} />
            <stop offset="95%" stopColor="var(--color-netCents)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="onDate"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={48}
          tickFormatter={(value: string) => formatIsoDate(value)}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={56}
          tickFormatter={(value: number) => formatCompact(value)}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(value) => formatIsoDate(String(value), 'full')}
              formatter={(value) => [formatCents(Number(value)), 'Net worth']}
            />
          }
        />
        <Area
          dataKey="netCents"
          type="monotone"
          fill="url(#netWorthFill)"
          stroke="var(--color-netCents)"
          strokeWidth={2}
        />
      </AreaChart>
    </ChartContainer>
  );
}
