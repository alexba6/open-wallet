'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

export interface DateRange {
  from?: string;
  to?: string;
}

export function useNetWorthSummary() {
  return useQuery({
    queryKey: queryKeys.analyticsSummary,
    queryFn: () => api.analytics.summary(),
  });
}

export function useNetWorth(range: DateRange = {}) {
  return useQuery({
    queryKey: queryKeys.netWorth(range),
    queryFn: () => api.analytics.netWorth(range),
    // Changing the window must not send the curve back to a skeleton: the previous one
    // is kept until the next arrives.
    placeholderData: (previous) => previous,
  });
}

export function useSpendingByCategory(range: DateRange = {}) {
  return useQuery({
    queryKey: queryKeys.spendingByCategory(range),
    queryFn: () => api.analytics.spendingByCategory(range),
  });
}

/**
 * What each category weighs over the period, indexed by identifier.
 *
 * A `Map` rather than the raw array: the caller already holds the category tree and
 * only has to hook an amount onto each node it renders.
 */
export function useCategoryTotals(range: DateRange = {}) {
  return useQuery({
    queryKey: queryKeys.categoryTotals(range),
    queryFn: () => api.analytics.categoryTotals(range),
    select: (rows) => new Map(rows.map((row) => [row.categoryId, row])),
    // Changing the period must not empty the rows of the screen: the previous amounts
    // are kept until the next ones arrive.
    placeholderData: (previous) => previous,
  });
}

export function useSpendingMonthly(months = 12) {
  return useQuery({
    queryKey: queryKeys.spendingMonthly(months),
    queryFn: () => api.analytics.spendingMonthly({ months }),
  });
}

export function useCashFlow(input: DateRange & { rootId?: string } = {}) {
  return useQuery({
    queryKey: queryKeys.cashFlow(input),
    queryFn: () => api.analytics.cashFlow(input),
    // Keep the previous diagram while the next one loads: without this, every descent
    // into a category would flash a skeleton.
    placeholderData: (previous) => previous,
  });
}

export function useAccountBalance(accountId: string, range: DateRange = {}) {
  return useQuery({
    queryKey: queryKeys.accountBalance(accountId, range),
    queryFn: () => api.analytics.accountBalance({ accountId, ...range }),
    enabled: Boolean(accountId),
  });
}
