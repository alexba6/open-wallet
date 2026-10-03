'use client';

import type { TransactionDetail, TransactionSortField } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@open-wallet/ui/components/table';
import { cn } from '@open-wallet/ui/lib/utils';
import { ArrowLeftRight, ChevronDown, ChevronsUpDown, ChevronUp, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CategoryDot } from '@/components/category-dot';
import { formatCents, formatIsoDate } from '@/lib/format';
import type { TransactionRow } from './describe';
import type { useTransactionFilters } from './use-filters';

type LocalSort = { field: 'account'; direction: 'asc' | 'desc' } | null;

function SortIcon({ active, direction }: { active: boolean; direction: 'asc' | 'desc' }) {
  if (!active) {
    return <ChevronsUpDown className="size-3.5 text-muted-foreground/50" aria-hidden />;
  }
  return direction === 'asc' ? (
    <ChevronUp className="size-3.5" aria-hidden />
  ) : (
    <ChevronDown className="size-3.5" aria-hidden />
  );
}

/** Clickable header, sorted on the server side — the position in the whole list. */
function ServerSortHeader({
  label,
  field,
  filters,
  className,
}: {
  label: string;
  field: TransactionSortField;
  filters: ReturnType<typeof useTransactionFilters>;
  className?: string;
}) {
  const active = filters.raw.sort === field;

  return (
    <button
      type="button"
      onClick={() => filters.toggleSort(field)}
      className={cn(
        'flex items-center gap-1 hover:text-foreground',
        active && 'text-foreground',
        className,
      )}
    >
      {label}
      <SortIcon active={active} direction={filters.raw.order} />
    </button>
  );
}

/**
 * "Category / Account" header, sorted on the screen only.
 *
 * A transaction may target several accounts (transfer) or several categories (split):
 * there is no single column to sort in the database, hence no possible cursor. Only the
 * rows already loaded on this page are sorted, not the whole result set.
 */
function LocalSortHeader({
  localSort,
  setLocalSort,
}: {
  localSort: LocalSort;
  setLocalSort: (next: LocalSort) => void;
}) {
  const active = localSort !== null;

  return (
    <button
      type="button"
      onClick={() =>
        setLocalSort(
          active && localSort?.direction === 'asc'
            ? { field: 'account', direction: 'desc' }
            : { field: 'account', direction: 'asc' },
        )
      }
      className={cn('flex items-center gap-1 hover:text-foreground', active && 'text-foreground')}
      title="Only sorts the rows displayed on this page"
    >
      Category / Account
      <SortIcon active={active} direction={localSort?.direction ?? 'asc'} />
    </button>
  );
}

/**
 * The table: five aligned columns, made for comparing and sorting.
 *
 * The other reading of the same data is {@link TransactionsCardsView}. Sorting by
 * account stays here: it is a column manipulation, it makes no sense in a statement.
 */
export function TransactionsTableView({
  rows,
  filters,
  onOpen,
  onDelete,
}: {
  rows: TransactionRow[];
  filters: ReturnType<typeof useTransactionFilters>;
  onOpen: (transaction: TransactionDetail) => void;
  onDelete: (transaction: TransactionDetail) => void;
}) {
  const [localSort, setLocalSort] = useState<LocalSort>(null);

  const sorted = useMemo(() => {
    if (!localSort) {
      return rows;
    }

    const sign = localSort.direction === 'asc' ? 1 : -1;
    return [...rows].sort(
      (a, b) => sign * a.summary.accounts.join(' → ').localeCompare(b.summary.accounts.join(' → ')),
    );
  }, [rows, localSort]);

  return (
    <div className="rounded-lg border border-border">
      {/* The fixed columns add up to more than a phone screen: the table is given a
          minimum width so that it scrolls horizontally in its own container, rather than
          crushing the description down to a few pixels. */}
      <Table className="min-w-[42rem] table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-28">
              <ServerSortHeader label="Date" field="bookedAt" filters={filters} />
            </TableHead>
            <TableHead>Description</TableHead>
            <TableHead className="w-56">
              <LocalSortHeader localSort={localSort} setLocalSort={setLocalSort} />
            </TableHead>
            <TableHead className="w-32 text-right">
              <ServerSortHeader
                label="Amount"
                field="amountCents"
                filters={filters}
                className="ml-auto"
              />
            </TableHead>
            <TableHead className="w-10">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map(({ transaction, summary }) => {
            const isTransfer = transaction.kind === 'TRANSFER';

            return (
              <TableRow
                key={transaction.id}
                onClick={() => onOpen(transaction)}
                className="cursor-pointer"
              >
                <TableCell className="text-muted-foreground tabular-nums">
                  {formatIsoDate(transaction.bookedAt)}
                </TableCell>

                <TableCell>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{transaction.description}</span>
                    {transaction.status === 'PENDING' && (
                      <Badge variant="secondary" className="shrink-0">
                        pending
                      </Badge>
                    )}
                  </span>
                </TableCell>

                <TableCell className="truncate text-muted-foreground">
                  {isTransfer ? (
                    <span className="inline-flex items-center gap-1">
                      <ArrowLeftRight className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{summary.accounts.join(' → ') || '—'}</span>
                    </span>
                  ) : (
                    <span className="flex min-w-0 items-center gap-1.5">
                      {summary.categories.length === 0 ? (
                        <span>—</span>
                      ) : (
                        summary.categories.map((category) => (
                          <span
                            key={category.entryId}
                            className="flex min-w-0 items-center gap-1.5"
                          >
                            <CategoryDot color={category.color} />
                            <span className="truncate">{category.name}</span>
                          </span>
                        ))
                      )}
                      {summary.accounts.length > 0 && (
                        <span className="shrink-0 text-muted-foreground/70">
                          · {summary.accounts.join(', ')}
                        </span>
                      )}
                    </span>
                  )}
                </TableCell>

                <TableCell
                  className={cn(
                    'text-right tabular-nums',
                    !isTransfer && summary.signedCents > 0 && 'text-success',
                  )}
                >
                  {isTransfer
                    ? formatCents(summary.signedCents)
                    : formatCents(summary.signedCents, { signed: true })}
                </TableCell>

                <TableCell>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete “${transaction.description}”`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(transaction);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
