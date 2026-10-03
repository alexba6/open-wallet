'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';

export function useBudgets(includeInactive = false) {
  return useQuery({
    queryKey: ['budgets', includeInactive],
    queryFn: () => api.budgets.list({ includeInactive }),
  });
}

function useInvalidateBudgets() {
  const client = useQueryClient();
  return () => void client.invalidateQueries({ queryKey: ['budgets'] });
}

export function useCreateBudget() {
  const invalidate = useInvalidateBudgets();
  return useMutation({
    mutationFn: (input: Parameters<typeof api.budgets.create>[0]) => api.budgets.create(input),
    onSuccess: invalidate,
  });
}

export function useUpdateBudget() {
  const invalidate = useInvalidateBudgets();
  return useMutation({
    mutationFn: (input: Parameters<typeof api.budgets.update>[0]) => api.budgets.update(input),
    onSuccess: invalidate,
  });
}

export function useDeleteBudget() {
  const invalidate = useInvalidateBudgets();
  return useMutation({
    mutationFn: (id: string) => api.budgets.remove({ id }),
    onSuccess: invalidate,
  });
}
