'use client';

import { Button } from '@open-wallet/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@open-wallet/ui/components/empty';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@open-wallet/ui/components/toggle-group';
import { Waypoints } from 'lucide-react';
import { useState } from 'react';
import { PageBody } from '@/features/layout/page-body';
import { PageHeader } from '@/features/layout/page-header';
import { CashFlowSankey } from './cash-flow-sankey';
import { CashFlowTrail } from './cash-flow-trail';
import { CategoryBreakdown } from './category-breakdown';
import { DateRangePicker } from './date-range-picker';
import { MonthlySpendingChart } from './monthly-spending-chart';
import { NetWorthChart } from './net-worth-chart';
import { useCashFlow, useNetWorth, useSpendingByCategory, useSpendingMonthly } from './queries';
import { useCashFlowRoot } from './use-cash-flow-root';
import { useDateRange } from './use-date-range';

const MONTH_OPTIONS = [6, 12, 24] as const;

export function AnalysisScreen() {
  const range = useDateRange();
  const [months, setMonths] = useState<(typeof MONTH_OPTIONS)[number]>(12);

  const netWorth = useNetWorth({ from: range.from, to: range.to });
  const breakdown = useSpendingByCategory({ from: range.from, to: range.to });
  const root = useCashFlowRoot();
  const cashFlow = useCashFlow({ from: range.from, to: range.to, rootId: root.rootId });
  const monthly = useSpendingMonthly(months);

  return (
    <>
      <PageHeader title="Analysis" />

      <PageBody>
        <DateRangePicker range={range} />

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>
              Cash flow — {range.from} → {range.to}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {cashFlow.isError ? (
              <Empty className="h-64">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Waypoints />
                  </EmptyMedia>
                  <EmptyTitle>Category not found</EmptyTitle>
                  <EmptyDescription>
                    This category no longer exists, or cannot be expanded.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button type="button" variant="outline" size="sm" onClick={root.close}>
                    Back to the overview
                  </Button>
                </EmptyContent>
              </Empty>
            ) : !cashFlow.data ? (
              <Skeleton className="h-80 w-full" />
            ) : (
              <>
                <CashFlowTrail
                  trail={cashFlow.data.trail}
                  onOpen={root.open}
                  onReset={root.close}
                />
                <CashFlowSankey flow={cashFlow.data} onOpen={root.open} />
              </>
            )}
          </CardContent>
        </Card>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>
              Expense breakdown — {range.from} → {range.to}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {breakdown.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <CategoryBreakdown rows={breakdown.data ?? []} />
            )}
          </CardContent>
        </Card>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Expenses and income by month</CardTitle>
            <CardAction>
              <ToggleGroup
                variant="outline"
                spacing={0}
                size="sm"
                aria-label="Number of months"
                value={[String(months)]}
                onValueChange={(next) => {
                  const [chosen] = next;
                  if (chosen) {
                    setMonths(Number(chosen) as typeof months);
                  }
                }}
              >
                {MONTH_OPTIONS.map((option) => (
                  <ToggleGroupItem key={option} value={String(option)}>
                    {option} months
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </CardAction>
          </CardHeader>
          <CardContent>
            {monthly.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <MonthlySpendingChart rows={monthly.data ?? []} />
            )}
          </CardContent>
        </Card>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>
              Net worth — {range.from} → {range.to}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {netWorth.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <NetWorthChart points={netWorth.data ?? []} />
            )}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
