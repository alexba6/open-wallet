'use client';

import type { CreateHousehold, SessionUser } from '@open-wallet/contracts';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

/**
 * Adopts the session returned by a household switch.
 *
 * `clear()` first of all: every cache entry — accounts, transactions, budgets, analyses
 * — belongs to the household just left. Invalidating them one by one would inevitably
 * let something through, and the previous household's figures would show for a second
 * too long.
 *
 * `refresh()` next: the sidebar gets its session from a server component, which will
 * know nothing of the switch unless asked again.
 */
function adoptSession(client: QueryClient, refresh: () => void, user: SessionUser): void {
  client.clear();
  client.setQueryData(queryKeys.session, user);
  refresh();
}

export function useSwitchHousehold() {
  const client = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: (tenantId: string) => api.households.switch({ tenantId }),
    onSuccess: (user) => adoptSession(client, () => router.refresh(), user),
  });
}

export function useCreateHousehold() {
  const client = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: (input: CreateHousehold) => api.households.create(input),
    onSuccess: (user) => adoptSession(client, () => router.refresh(), user),
  });
}

export function useLeaveHousehold() {
  const client = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: (tenantId: string) => api.households.leave({ tenantId }),
    onSuccess: (user) => adoptSession(client, () => router.refresh(), user),
  });
}

/** The user's role in the active household — which decides the actions offered. */
export function activeRole(user: SessionUser) {
  return user.tenants.find((tenant) => tenant.id === user.activeTenantId)?.role ?? 'VIEWER';
}

export const ROLE_LABEL = {
  OWNER: 'Owner',
  ADMIN: 'Administrator',
  MEMBER: 'Member',
  VIEWER: 'Read-only',
} as const;

/** Error message of an oRPC call — the API already writes for the user. */
export function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) {
      return message;
    }
  }

  return fallback;
}
