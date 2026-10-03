'use client';

import type { CategorySpending } from '@open-wallet/contracts';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@open-wallet/ui/components/chart';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@open-wallet/ui/components/empty';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { categoryColorVar } from '@/lib/category-color';
import { formatCents } from '@/lib/format';

/** The eight largest categories: beyond that, a chart becomes unreadable. */
const MAX_ROWS = 8;

export function CategoryBreakdown({ rows }: { rows: CategorySpending[] }) {
  const top = rows.slice(0, MAX_ROWS);

  // The category's hue first; the neutral shades of the theme only serve as a fallback,
  // for a category nobody has picked a colour for. A bar and its ribbon in the flow
  // diagram thus share the same colour, which is the whole point of storing them.
  const config = Object.fromEntries(
    top.map((row, index) => [
      row.categoryId,
      {
        label: row.name,
        color: categoryColorVar(row.color) ?? `var(--chart-${(index % 5) + 1})`,
      },
    ]),
  ) satisfies ChartConfig;

  const data = top.map((row) => ({
    categoryId: row.categoryId,
    name: row.name,
    amountCents: row.amountCents,
    fill: `var(--color-${row.categoryId})`,
  }));

  if (top.length === 0) {
    return (
      <Empty className="h-48">
        <EmptyHeader>
          <EmptyTitle>No expenses</EmptyTitle>
          <EmptyDescription>Nothing was spent over the selected period.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 24, top: 4, bottom: 4 }}>
        <CartesianGrid horizontal={false} />
        <XAxis
          type="number"
          tickLine={false}
          axisLine={false}
          tickFormatter={(value: number) => formatCents(value)}
        />
        <YAxis
          type="category"
          dataKey="name"
          tickLine={false}
          axisLine={false}
          width={110}
          tickMargin={8}
        />
        <ChartTooltip
          content={<ChartTooltipContent formatter={(value) => [formatCents(Number(value)), '']} />}
        />
        <Bar dataKey="amountCents" radius={4} />
      </BarChart>
    </ChartContainer>
  );
}
