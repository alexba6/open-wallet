'use client';

import type { CreateTransaction, TransactionFilters } from '@open-wallet/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

/**
 * Cursor-paginated list, one page at a time.
 *
 * The position ("which page") lives outside the URL: it is a stack of visited cursors,
 * reset as soon as the filters or the sort change — going back after changing the
 * filter would make no sense. `nextCursor` is always passed back as is, never
 * recomputed as an offset: an offset skips or repeats rows as soon as something is
 * written while reading.
 */
export function useTransactionsPage(filters: TransactionFilters) {
  const [history, setHistory] = useState<(string | null)[]>([null]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `filters` changes reference with each filter/sort change (memoized upstream), which is what must reset pagination.
  useEffect(() => {
    setHistory([null]);
  }, [filters]);

  const cursor = history.at(-1) ?? null;

  const query = useQuery({
    queryKey: queryKeys.transactions({ ...filters, cursor }),
    queryFn: () => api.transactions.list({ ...filters, cursor: cursor ?? undefined }),
    placeholderData: keepPreviousData,
  });

  const nextCursor = query.data?.nextCursor ?? null;
  const totalCount = query.data?.totalCount ?? 0;

  return {
    ...query,
    items: query.data?.items ?? [],
    page: history.length,
    pageCount: Math.max(1, Math.ceil(totalCount / filters.limit)),
    totalCount,
    hasPrevious: history.length > 1,
    hasNext: nextCursor !== null,
    goNext: () => {
      if (nextCursor) {
        setHistory((h) => [...h, nextCursor]);
      }
    },
    goPrevious: () => setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h)),
  };
}

/**
 * Invalidates everything a write makes obsolete.
 *
 * The list and the balances, of course — but also the analyses and the budgets: quick
 * entry opens from the dashboard, where the new transaction would otherwise appear next
 * to a "spent this month" and envelopes stuck at their previous figures. Products too:
 * voiding or deleting an expense removes its purchases from the price history.
 */
function useLedgerInvalidation() {
  const client = useQueryClient();

  return () => {
    for (const key of [['transactions'], ['accounts'], ['analytics'], ['budgets'], ['products']]) {
      void client.invalidateQueries({ queryKey: key });
    }
  };
}

export function useUpdateTransaction() {
  const invalidate = useLedgerInvalidation();

  return useMutation({
    mutationFn: (input: Parameters<typeof api.transactions.update>[0]) =>
      api.transactions.update(input),
    onSuccess: invalidate,
  });
}

export function useCreateTransaction() {
  const invalidate = useLedgerInvalidation();

  return useMutation({
    mutationFn: (input: z.infer<typeof CreateTransaction>) => api.transactions.create(input),
    onSuccess: invalidate,
  });
}

export function useCreateTransfer() {
  const invalidate = useLedgerInvalidation();

  return useMutation({
    mutationFn: (input: Parameters<typeof api.transactions.transfer>[0]) =>
      api.transactions.transfer(input),
    onSuccess: invalidate,
  });
}
