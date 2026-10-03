'use client';

import type { MonthlySpending } from '@open-wallet/contracts';
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@open-wallet/ui/components/chart';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { formatCents } from '@/lib/format';

const MONTH_LABEL = new Intl.DateTimeFormat('en-GB', { month: 'short' });

const config = {
  spentCents: { label: 'Expenses', color: 'var(--chart-2)' },
  incomeCents: { label: 'Income', color: 'var(--chart-1)' },
} satisfies ChartConfig;

export function MonthlySpendingChart({ rows }: { rows: MonthlySpending[] }) {
  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <BarChart data={rows} margin={{ left: 0, right: 12, top: 12, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="month"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tickFormatter={(value: string) => MONTH_LABEL.format(new Date(`${value}-01T12:00:00Z`))}
        />
        <YAxis tickLine={false} axisLine={false} tickMargin={8} width={56} hide />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(value) => MONTH_LABEL.format(new Date(`${value}-01T12:00:00Z`))}
              formatter={(value) => formatCents(Number(value))}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="incomeCents" fill="var(--color-incomeCents)" radius={[4, 4, 0, 0]} />
        <Bar dataKey="spentCents" fill="var(--color-spentCents)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ChartContainer>
  );
}
