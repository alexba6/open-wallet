'use client';

import type { TransactionDetail } from '@open-wallet/contracts';
import { Alert, AlertTitle } from '@open-wallet/ui/components/alert';
import { Button } from '@open-wallet/ui/components/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@open-wallet/ui/components/empty';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { ChevronLeft, ChevronRight, Receipt, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageBody } from '../layout/page-body';
import { describeTransaction } from './describe';
import { EditTransactionDialog } from './edit-transaction-dialog';
import { useTransactionsPage } from './queries';
import { TransactionsCardsView } from './transactions-cards';
import { TransactionsTableView } from './transactions-table';
import { useDeferredDelete } from './use-deferred-delete';
import type { TransactionView, useTransactionFilters } from './use-filters';

/**
 * The list of transactions: loading, empty states, pagination, editing.
 *
 * Everything that does not depend on layout lives here, and the two views — table and
 * statement — are only two ways of drawing the same rows. Switching views therefore
 * reloads nothing: it is the same page.
 */
export function TransactionsList({
  filters,
  view,
}: {
  filters: ReturnType<typeof useTransactionFilters>;
  view: TransactionView;
}) {
  const {
    items,
    isPending,
    isError,
    page,
    pageCount,
    totalCount,
    hasPrevious,
    hasNext,
    goPrevious,
    goNext,
  } = useTransactionsPage(filters.query);
  const { hidden, remove } = useDeferredDelete();
  const [editing, setEditing] = useState<TransactionDetail | null>(null);

  const rows = useMemo(
    () =>
      items
        // Hidden during the grace period: the row leaves at the moment of the click,
        // the request only five seconds later.
        .filter((transaction) => !hidden.has(transaction.id))
        .map((transaction) => ({
          transaction,
          summary: describeTransaction(transaction),
        })),
    [items, hidden],
  );

  if (isPending) {
    return (
      <div className="flex flex-col gap-2 p-4 sm:p-6">
        {Array.from({ length: 8 }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton
          <Skeleton key={index} className="h-11 w-full" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-4 sm:p-6">
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Could not load. Is the API running?</AlertTitle>
        </Alert>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Receipt />
          </EmptyMedia>
          <EmptyTitle>No transactions</EmptyTitle>
          <EmptyDescription>
            {filters.activeCount > 0
              ? 'No transaction matches these filters.'
              : 'Press N to record your first expense.'}
          </EmptyDescription>
        </EmptyHeader>
        {filters.activeCount > 0 && (
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={filters.reset}>
              Clear filters
            </Button>
          </EmptyContent>
        )}
      </Empty>
    );
  }

  return (
    <PageBody className="flex flex-col gap-4">
      {view === 'cards' ? (
        <TransactionsCardsView
          rows={rows}
          // Grouping by day only makes sense on a list sorted by date: sorted by
          // amount, each row would be its own day.
          groupByDate={filters.raw.sort === 'bookedAt'}
          onOpen={setEditing}
          onDelete={remove}
        />
      ) : (
        <TransactionsTableView
          rows={rows}
          filters={filters}
          onOpen={setEditing}
          onDelete={remove}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Page {page} of {pageCount}
          <span className="text-muted-foreground/70">
            {' '}
            · {totalCount} transaction{totalCount > 1 ? 's' : ''}
          </span>
        </p>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={goPrevious} disabled={!hasPrevious}>
            <ChevronLeft data-icon="inline-start" />
            Previous
          </Button>
          <Button variant="outline" size="sm" onClick={goNext} disabled={!hasNext}>
            Next
            <ChevronRight data-icon="inline-end" />
          </Button>
        </div>
      </div>

      <EditTransactionDialog
        transaction={editing}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </PageBody>
  );
}
