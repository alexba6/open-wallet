'use client';

import type { TransactionFilters } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@open-wallet/ui/components/empty';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { cn } from '@open-wallet/ui/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight } from 'lucide-react';
import { LoadFailed } from '@/components/load-failed';
import { describeTransaction } from '@/features/transactions/describe';
import { api } from '@/lib/api-client';
import { categoryColorOrMuted } from '@/lib/category-color';
import { formatCents, formatIsoDate } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';

/**
 * The six latest transactions. Enough to recognize one's week, too few to be tempted to
 * read the statement here rather than on the dedicated screen.
 */
const RECENT: TransactionFilters = {
  includeDescendants: true,
  statuses: ['POSTED', 'PENDING'],
  limit: 6,
  sortBy: 'bookedAt',
  order: 'desc',
};

export function RecentTransactions() {
  const { data, isPending, isError } = useQuery({
    // The same key factory as the transactions screen: recording something invalidates
    // `['transactions']` and refreshes this list along the way, without having to
    // remember it here.
    queryKey: queryKeys.transactions(RECENT),
    queryFn: () => api.transactions.list(RECENT),
  });

  // The `!data` of the empty state below also catches failure: without this test first,
  // an outage would announce itself as an empty statement.
  if (isError) {
    return <LoadFailed />;
  }

  if (isPending) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 5 }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    );
  }

  if (!data || data.items.length === 0) {
    return (
      <Empty className="h-56">
        <EmptyHeader>
          <EmptyTitle>No transactions</EmptyTitle>
          <EmptyDescription>The latest ones will show up here.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <ul className="flex flex-col">
      {data.items.map((transaction) => {
        const summary = describeTransaction(transaction);
        const isTransfer = transaction.kind === 'TRANSFER';
        const color = categoryColorOrMuted(summary.categories[0]?.color);

        const meta = isTransfer
          ? summary.accounts.join(' → ') || '—'
          : [
              summary.categories.map((category) => category.name).join(', ') || 'Uncategorized',
              ...summary.accounts,
            ].join(' · ');

        return (
          <li
            key={transaction.id}
            className="flex items-center gap-3 border-border border-b py-2.5 last:border-b-0"
          >
            {/* The initial of the label, tinted by the category: it tells apart two
                lines of the same amount without reading anything. A lighter cousin of
                the statement's badge — neither button nor action. */}
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-full font-medium text-[13px]"
              style={{ backgroundColor: `color-mix(in oklab, ${color} 18%, transparent)`, color }}
            >
              {isTransfer ? (
                <ArrowLeftRight className="size-3.5" />
              ) : (
                transaction.description.trim().charAt(0).toUpperCase() || '·'
              )}
            </span>

            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium text-sm">{transaction.description}</span>
                {/* The same marker as on the statement: without it, an uncleared
                    transaction would be indistinguishable from a posted one. */}
                {transaction.status === 'PENDING' && (
                  <Badge variant="secondary" className="shrink-0">
                    pending
                  </Badge>
                )}
              </span>
              <span className="truncate text-muted-foreground text-xs">
                {formatIsoDate(transaction.bookedAt)} · {meta}
              </span>
            </span>

            <span
              className={cn(
                'shrink-0 font-medium text-sm tabular-nums',
                !isTransfer && summary.signedCents > 0 && 'text-success',
              )}
            >
              {isTransfer
                ? formatCents(summary.signedCents)
                : formatCents(summary.signedCents, { signed: true })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
