'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

export function useProducts(filters: { search?: string; limit?: number }, enabled = true) {
  const input = { search: filters.search?.trim() || undefined, limit: filters.limit ?? 100 };

  return useQuery({
    queryKey: queryKeys.products(input),
    queryFn: () => api.products.list(input),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** A label, a size or a deletion also shows in the displayed items. */
function useCatalogInvalidation() {
  const client = useQueryClient();

  return () => {
    void client.invalidateQueries({ queryKey: ['products'] });
    void client.invalidateQueries({ queryKey: ['receipt-items'] });
  };
}

export function useCreateProduct() {
  const invalidate = useCatalogInvalidation();

  return useMutation({
    mutationFn: (input: Parameters<typeof api.products.create>[0]) => api.products.create(input),
    onSuccess: invalidate,
  });
}

export function useUpdateProduct() {
  const invalidate = useCatalogInvalidation();

  return useMutation({
    mutationFn: (input: Parameters<typeof api.products.update>[0]) => api.products.update(input),
    onSuccess: invalidate,
  });
}

export function useRemoveProduct() {
  const invalidate = useCatalogInvalidation();

  return useMutation({
    mutationFn: (id: string) => api.products.remove({ id }),
    onSuccess: invalidate,
  });
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: queryKeys.product(id),
    queryFn: () => api.products.get({ id }),
    enabled: Boolean(id),
  });
}

export function usePriceHistory(id: string) {
  return useQuery({
    queryKey: queryKeys.priceHistory(id),
    queryFn: () => api.products.priceHistory({ id }),
    enabled: Boolean(id),
  });
}

export function useMergeProduct() {
  const invalidate = useCatalogInvalidation();

  return useMutation({
    mutationFn: (input: Parameters<typeof api.products.merge>[0]) => api.products.merge(input),
    onSuccess: invalidate,
  });
}

export function useReceiptItems(transactionId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.receiptItems(transactionId ?? ''),
    queryFn: () => api.receiptItems.list({ id: transactionId as string }),
    enabled: enabled && transactionId !== null,
  });
}

export function useReplaceReceiptItems() {
  const invalidate = useCatalogInvalidation();

  return useMutation({
    mutationFn: (input: Parameters<typeof api.receiptItems.replace>[0]) =>
      api.receiptItems.replace(input),
    onSuccess: invalidate,
  });
}

/** Readable message of an API error, without assuming its exact shape. */
export function errorMessage(cause: unknown, fallback: string): string {
  return typeof cause === 'object' && cause !== null && 'message' in cause
    ? String((cause as { message: unknown }).message)
    : fallback;
}
