'use client';

import type { TransactionFilters, TransactionSortField } from '@open-wallet/contracts';
import { useIsMobile } from '@open-wallet/ui/hooks/use-mobile';
import {
  parseAsArrayOf,
  parseAsString,
  parseAsStringLiteral,
  useQueryState,
  useQueryStates,
} from 'nuqs';
import { useMemo } from 'react';

const ORDERS = ['desc', 'asc'] as const;
const SORT_FIELDS: readonly TransactionSortField[] = ['bookedAt', 'amountCents', 'description'];

/**
 * Filter state, carried by the URL.
 *
 * Direct consequence: a filtered view can be shared, bookmarked and reloaded as is.
 * Without this, the same filter gets rebuilt every week.
 */
export function useTransactionFilters() {
  const [raw, setRaw] = useQueryStates(
    {
      from: parseAsString,
      to: parseAsString,
      q: parseAsString.withDefault(''),
      accounts: parseAsArrayOf(parseAsString).withDefault([]),
      categories: parseAsArrayOf(parseAsString).withDefault([]),
      sort: parseAsStringLiteral(SORT_FIELDS).withDefault('bookedAt'),
      order: parseAsStringLiteral(ORDERS).withDefault('desc'),
    },
    { history: 'replace', clearOnDefault: true },
  );

  const query = useMemo<TransactionFilters>(
    () => ({
      from: raw.from ?? undefined,
      to: raw.to ?? undefined,
      search: raw.q || undefined,
      accountIds: raw.accounts.length > 0 ? raw.accounts : undefined,
      categoryIds: raw.categories.length > 0 ? raw.categories : undefined,
      includeDescendants: true,
      statuses: ['POSTED', 'PENDING'],
      limit: 50,
      sortBy: raw.sort,
      order: raw.order,
    }),
    [raw],
  );

  const activeCount =
    (raw.from ? 1 : 0) +
    (raw.to ? 1 : 0) +
    (raw.q ? 1 : 0) +
    raw.accounts.length +
    raw.categories.length;

  const reset = () =>
    setRaw({
      from: null,
      to: null,
      q: '',
      accounts: [],
      categories: [],
      sort: 'bookedAt',
      order: 'desc',
    });

  /**
   * Clicking an already sorted column reverses the direction; on another one, it starts
   * again in desc.
   */
  const toggleSort = (field: TransactionSortField) => {
    void setRaw((current) => ({
      sort: field,
      order: current.sort === field && current.order === 'desc' ? 'asc' : 'desc',
    }));
  };

  return { raw, setRaw, query, activeCount, reset, toggleSort };
}

export const TRANSACTION_VIEWS = ['table', 'cards'] as const;
export type TransactionView = (typeof TRANSACTION_VIEWS)[number];

/**
 * Chosen view: the table, or the statement as cards.
 *
 * In the URL like the filters — a screen can be replayed identically — but deliberately
 * separate: it is not a criterion, and a saved view has no business imposing a layout.
 * Without an explicit choice the screen decides, the table needing a width a phone does
 * not have.
 */
export function useTransactionView() {
  const isMobile = useIsMobile();
  const [chosen, setChosen] = useQueryState('view', parseAsStringLiteral(TRANSACTION_VIEWS));

  return {
    view: chosen ?? (isMobile ? 'cards' : 'table'),
    setView: (next: TransactionView) => {
      void setChosen(next, { history: 'replace' });
    },
  };
}
