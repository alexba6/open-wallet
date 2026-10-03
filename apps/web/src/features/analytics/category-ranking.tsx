'use client';

import type { CategorySpending } from '@open-wallet/contracts';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@open-wallet/ui/components/empty';
import Link from 'next/link';
import { categoryColorOrMuted } from '@/lib/category-color';
import { formatCents } from '@/lib/format';

/** Beyond this, the tail of the distribution teaches nothing more: it is aggregated. */
const MAX_ROWS = 6;

const PERCENT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/**
 * What a category weighs in the total, refunds set aside.
 *
 * A category whose refunds exceed its expenses over the period comes out negative.
 * Leaving it in the sum skews everything derived from it: a total smaller than its
 * parts gives "10,000%" and overflowing bars, and a zero total passes two very real
 * lines off as a period without expenses. The displayed amount remains the true one.
 */
function weightOf(row: CategorySpending): number {
  return Math.max(0, row.amountCents);
}

/**
 * The ranking of the period's spending categories, each with its share.
 *
 * A ranking rather than a bar chart: on a dashboard, the question is not the shape of
 * the distribution but "where does the money go, and in what proportion". An amount
 * readable to the cent, a percentage and a share bar answer all three at once, in a
 * third of the height a chart would need. The full diagram stays on the Analysis
 * screen.
 *
 * Each line leads to the entries behind it, period carried over: a dashboard that opens
 * onto nothing forces people to rebuild the filter by hand on the transactions screen.
 */
export function CategoryRanking({
  rows,
  from,
  to,
}: {
  rows: CategorySpending[];
  from: string;
  to: string;
}) {
  const sorted = [...rows].sort((a, b) => b.amountCents - a.amountCents);
  const total = sorted.reduce((sum, row) => sum + weightOf(row), 0);

  if (total === 0) {
    return (
      <Empty className="h-56">
        <EmptyHeader>
          <EmptyTitle>No expenses</EmptyTitle>
          <EmptyDescription>Nothing was spent over the period.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const top = sorted.slice(0, MAX_ROWS);
  const restCents = total - top.reduce((sum, row) => sum + weightOf(row), 0);

  return (
    <div className="flex flex-col gap-1">
      {top.map((row) => {
        const share = (weightOf(row) / total) * 100;
        const color = categoryColorOrMuted(row.color);

        return (
          <Link
            key={row.categoryId}
            href={`/transactions?categories=${row.categoryId}&from=${from}&to=${to}`}
            className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
          >
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <span className="truncate font-medium text-sm">{row.name}</span>
                </span>
                <span className="shrink-0 text-sm tabular-nums">
                  {formatCents(row.amountCents)}
                </span>
              </span>

              <span className="mt-1.5 flex items-center gap-2">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${Math.max(share, 1.5)}%`, backgroundColor: color }}
                  />
                </span>
                <span className="w-8 shrink-0 text-right text-muted-foreground text-xs tabular-nums">
                  {PERCENT.format(share)}%
                </span>
              </span>
            </span>
          </Link>
        );
      })}

      {restCents > 0 && (
        <p className="mt-2 flex items-baseline justify-between gap-3 border-border border-t pt-3 text-muted-foreground text-xs">
          <span>{sorted.length - top.length} other categories</span>
          <span className="tabular-nums">{formatCents(restCents)}</span>
        </p>
      )}
    </div>
  );
}
