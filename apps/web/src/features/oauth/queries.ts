'use client';

import type { OAuthScope } from '@open-wallet/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

/** oRPC error code of a failed call, if it carries one. */
export function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * Pending authorization request.
 *
 * No retry: a request that cannot be found has expired or has already been answered,
 * asking again would change nothing. No automatic refresh either: the screen must not
 * change under the eyes of someone about to click.
 */
export function useAuthorizationRequest(id: string) {
  return useQuery({
    queryKey: queryKeys.oauthRequest(id),
    queryFn: () => api.oauth.getRequest({ id }),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
}

export function useApproveRequest(id: string) {
  return useMutation({
    mutationFn: (input: { tenantId: string; scopes: OAuthScope[] }) =>
      api.oauth.approve({ id, ...input }),
  });
}

export function useDenyRequest(id: string) {
  return useMutation({ mutationFn: () => api.oauth.deny({ id }) });
}

export function useConnectedApps() {
  return useQuery({
    queryKey: queryKeys.connectedApps,
    queryFn: () => api.oauth.grants(),
  });
}

export function useMcpEndpoints() {
  return useQuery({
    queryKey: queryKeys.mcpEndpoints,
    queryFn: () => api.oauth.endpoints(),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useRevokeApp() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => api.oauth.revokeGrant({ id }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.connectedApps }),
  });
}
