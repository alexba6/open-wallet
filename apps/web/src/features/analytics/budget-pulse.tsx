'use client';

import type { BudgetLine } from '@open-wallet/contracts';
import { Button } from '@open-wallet/ui/components/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@open-wallet/ui/components/empty';
import { Progress } from '@open-wallet/ui/components/progress';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { cn } from '@open-wallet/ui/lib/utils';
import Link from 'next/link';
import { CategoryDot } from '@/components/category-dot';
import { LoadFailed } from '@/components/load-failed';
import { useBudgets } from '@/features/budgets/queries';
import { budgetIndicatorClass } from '@/features/budgets/status';
import { formatCents } from '@/lib/format';

/** Five lines: the categories about to slip, not the whole budget. */
const MAX_LINES = 5;

const PERCENT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/**
 * The state of current budgets, reduced to what needs watching.
 *
 * The lines of all active budgets are flattened then sorted by consumption rate: what
 * one comes to check on a dashboard is not the list of envelopes — that is on the
 * Budgets screen — but the ones about to give way. The order therefore brings
 * overspending up on its own, without anything to scan.
 */
export function BudgetPulse() {
  const budgets = useBudgets();

  // Before the empty state, not after: a failed request leaves `data` as `undefined`
  // and would pass an outage off as a household without budgets, with a button inviting
  // it to recreate the envelopes it already has.
  if (budgets.isError) {
    return <LoadFailed />;
  }

  if (budgets.isPending) {
    return (
      <div className="flex flex-col gap-4">
        {Array.from({ length: 4 }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );
  }

  const active = (budgets.data ?? []).filter((budget) => budget.isActive);

  if (active.length === 0) {
    return (
      <Empty className="h-56">
        <EmptyHeader>
          <EmptyTitle>No active budget</EmptyTitle>
          <EmptyDescription>
            One envelope per category, and overspending shows before the end of the month.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            size="sm"
            render={<Link href="/budgets" />}
            nativeButton={false}
          >
            Create a budget
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  const lines: BudgetLine[] = active
    .flatMap((budget) => budget.lines)
    .sort((a, b) => b.percentUsed - a.percentUsed)
    .slice(0, MAX_LINES);

  // Totals only cover monthly envelopes: each budget carries those of its own period,
  // and adding €500/month to €6,000/year would answer "€6,500" to a question about the
  // month. Without a monthly budget, no headline figure — the lines already say what
  // matters.
  const monthly = active.filter((budget) => budget.period === 'MONTHLY');
  const totalBudgeted = monthly.reduce((sum, budget) => sum + budget.totalBudgetedCents, 0);
  const totalSpent = monthly.reduce((sum, budget) => sum + budget.totalSpentCents, 0);
  const remaining = totalBudgeted - totalSpent;

  return (
    <div className="flex flex-col gap-4">
      {/* The headline figure: what is left in this month's envelopes. It answers "can I
          still spend this month?", which the line-by-line detail never gives at a
          glance. */}
      {monthly.length > 0 && (
        <div className="flex items-baseline justify-between gap-3">
          <span
            className={cn(
              'font-semibold text-xl tabular-nums tracking-tight',
              remaining < 0 && 'text-destructive',
            )}
          >
            {formatCents(remaining)}
          </span>
          <span className="text-muted-foreground text-xs">
            left this month out of {formatCents(totalBudgeted)}
          </span>
        </div>
      )}

      <ul className="flex flex-col gap-3.5">
        {lines.map((line) => (
          <li key={line.id}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <CategoryDot color={line.accountColor} />
                <span className="truncate text-sm">{line.accountName}</span>
              </span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {formatCents(line.spentCents)} / {formatCents(line.amountCents)}
              </span>
            </div>

            <Progress
              value={Math.min(100, Math.round(line.percentUsed))}
              className={cn('mt-1.5 gap-1', budgetIndicatorClass(line.status))}
              aria-label={`${line.accountName}: ${PERCENT.format(line.percentUsed)}% used`}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
