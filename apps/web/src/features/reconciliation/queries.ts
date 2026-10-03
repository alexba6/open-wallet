'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

export function useReconciliations(accountId: string) {
  return useQuery({
    queryKey: queryKeys.reconciliations(accountId),
    queryFn: () => api.reconciliations.list({ accountId }),
    enabled: Boolean(accountId),
  });
}

/** Invalidates everything a reconciliation may affect: balances, curves, audit log. */
function invalidateAfterLedgerChange(client: ReturnType<typeof useQueryClient>, accountId: string) {
  void client.invalidateQueries({ queryKey: queryKeys.reconciliations(accountId) });
  void client.invalidateQueries({ queryKey: ['accounts'] });
  void client.invalidateQueries({ queryKey: ['analytics'] });
  void client.invalidateQueries({ queryKey: ['transactions'] });
}

export function useCreateReconciliation(accountId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { statementDate: string; statementBalanceCents: number }) =>
      api.reconciliations.create({ accountId, ...input }),
    onSuccess: () => invalidateAfterLedgerChange(client, accountId),
  });
}

export function useAdjustReconciliation(accountId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.reconciliations.adjust({ id }),
    onSuccess: () => invalidateAfterLedgerChange(client, accountId),
  });
}
