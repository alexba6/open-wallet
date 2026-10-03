'use client';

import { useQueries } from '@tanstack/react-query';
import { useRealAccounts } from '@/features/accounts/queries';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

/** Window over which entries are counted to designate the checking account. */
export const ACTIVITY_MONTHS = 3;

/**
 * The "main" checking account: the one that saw the most entries over the last few
 * months.
 *
 * Nothing in the model designates a main account, and a household may have several.
 * Usage decides: `totalCount` of a one-row page gives the number of entries without
 * downloading anything. In a tie, the first in account display order wins.
 */
export function useMainCheckingAccount(from: string) {
  const accounts = useRealAccounts(true);

  const candidates = (accounts.data ?? []).filter(
    (account) => account.subtype === 'CHECKING' && !account.isArchived,
  );

  const counts = useQueries({
    queries: candidates.map((account) => {
      const filters = {
        accountIds: [account.id],
        from,
        includeDescendants: true,
        statuses: ['POSTED', 'PENDING'] as ('POSTED' | 'PENDING')[],
        limit: 1,
        sortBy: 'bookedAt' as const,
        order: 'desc' as const,
      };
      return {
        queryKey: queryKeys.transactions(filters),
        queryFn: () => api.transactions.list(filters),
      };
    }),
  });

  const isError = accounts.isError || counts.some((count) => count.isError);
  const isPending = accounts.isPending || counts.some((count) => count.isPending);

  let main: (typeof candidates)[number] | undefined;
  let activity = 0;
  candidates.forEach((account, index) => {
    const total = counts[index]?.data?.totalCount ?? 0;
    if (main === undefined || total > activity) {
      main = account;
      activity = total;
    }
  });

  return { account: main, activity, isPending, isError };
}
