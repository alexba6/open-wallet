'use client';

import type { TransactionDetail } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { cn } from '@open-wallet/ui/lib/utils';
import { ArrowLeftRight, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { categoryColorOrMuted } from '@/lib/category-color';
import { formatCents, formatDayLabel, formatIsoDate } from '@/lib/format';
import type { TransactionRow } from './describe';

/** A day of the statement: its rows, and what it cost or brought in. */
interface Day {
  iso: string;
  rows: TransactionRow[];
  netCents: number;
}

function groupByDay(rows: TransactionRow[]): Day[] {
  const days: Day[] = [];

  for (const row of rows) {
    const iso = row.transaction.bookedAt;
    const last = days.at(-1);
    // Rows arrive already sorted by date: simply grouping neighbours is enough, and it
    // preserves the server's order.
    const day = last?.iso === iso ? last : { iso, rows: [], netCents: 0 };
    if (day !== last) {
      days.push(day);
    }
    day.rows.push(row);
    // A transfer brings no money into the household and takes none out: counting it in
    // the day's balance would inflate the day without changing anything.
    if (row.transaction.kind !== 'TRANSFER') {
      day.netCents += row.summary.signedCents;
    }
  }

  return days;
}

/**
 * The leading badge, in the manner of a banking application.
 *
 * The initial rather than a generic pictogram: it tells two rows of the same amount
 * apart at a glance. A transfer has no merchant — it carries the symbol of movement.
 */
function Avatar({ row }: { row: TransactionRow }) {
  const isTransfer = row.transaction.kind === 'TRANSFER';
  const color = categoryColorOrMuted(row.summary.categories[0]?.color);
  const initial = row.transaction.description.trim().charAt(0).toUpperCase();

  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-full font-medium text-[13px]"
      style={{
        backgroundColor: `color-mix(in oklab, ${color} 18%, transparent)`,
        color,
      }}
    >
      {isTransfer ? <ArrowLeftRight className="size-4" /> : initial || '·'}
    </span>
  );
}

function Row({
  row,
  showDate,
  onOpen,
  onDelete,
}: {
  row: TransactionRow;
  /** When not grouped by day, each row carries its own date. */
  showDate: boolean;
  onOpen: (transaction: TransactionDetail) => void;
  onDelete: (transaction: TransactionDetail) => void;
}) {
  const { transaction, summary } = row;
  const isTransfer = transaction.kind === 'TRANSFER';

  const meta = isTransfer
    ? summary.accounts.join(' → ') || '—'
    : [
        summary.categories.map((category) => category.name).join(', ') || 'Uncategorized',
        ...summary.accounts,
      ].join(' · ');

  return (
    <li className="flex items-center">
      <button
        type="button"
        onClick={() => onOpen(transaction)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-2.5 pr-1 pl-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Avatar row={row} />

        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-sm">{transaction.description}</span>
            {transaction.status === 'PENDING' && (
              <Badge variant="secondary" className="shrink-0">
                pending
              </Badge>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
            {!isTransfer && summary.categories.length > 0 && (
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: categoryColorOrMuted(summary.categories[0]?.color) }}
              />
            )}
            <span className="truncate">
              {showDate ? `${formatIsoDate(transaction.bookedAt)} · ${meta}` : meta}
            </span>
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
      </button>

      <Button
        variant="ghost"
        size="icon-sm"
        className="mr-2 ml-1 shrink-0 text-muted-foreground"
        aria-label={`Delete “${transaction.description}”`}
        onClick={() => onDelete(transaction)}
      >
        <Trash2 />
      </Button>
    </li>
  );
}

/**
 * The statement: one list per day, in the manner of a banking application.
 *
 * The other reading of the same data as {@link TransactionsTableView} — without columns
 * to compare, but readable with one hand on a phone. Grouping assumes rows sorted by
 * date: sorted by amount, there would be as many days as rows, so the list stays flat
 * and each row carries its date.
 */
export function TransactionsCardsView({
  rows,
  groupByDate,
  onOpen,
  onDelete,
}: {
  rows: TransactionRow[];
  groupByDate: boolean;
  onOpen: (transaction: TransactionDetail) => void;
  onDelete: (transaction: TransactionDetail) => void;
}) {
  const days = useMemo(() => (groupByDate ? groupByDay(rows) : []), [rows, groupByDate]);

  if (!groupByDate) {
    return (
      <ul className="divide-y divide-border rounded-lg border border-border">
        {rows.map((row) => (
          <Row key={row.transaction.id} row={row} showDate onOpen={onOpen} onDelete={onDelete} />
        ))}
      </ul>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {days.map((day) => (
        <section key={day.iso}>
          <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
            <h2 className="font-medium text-muted-foreground text-sm first-letter:uppercase">
              {formatDayLabel(day.iso)}
            </h2>
            <span className="text-muted-foreground text-sm tabular-nums">
              {formatCents(day.netCents, { signed: true })}
            </span>
          </div>

          <ul className="divide-y divide-border rounded-lg border border-border">
            {day.rows.map((row) => (
              <Row
                key={row.transaction.id}
                row={row}
                showDate={false}
                onOpen={onOpen}
                onDelete={onDelete}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
