'use client';

import type { SessionUser } from '@open-wallet/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

/** Sends the user to the sign-in screen and brings them back where they were. */
export function redirectToLogin(next?: string): void {
  const target = next ?? `${window.location.pathname}${window.location.search}`;
  window.location.href = `/login?next=${encodeURIComponent(target)}`;
}

export function logout(): void {
  window.location.href = '/api/auth/logout';
}

export interface SessionState {
  user: SessionUser | null;
  isPending: boolean;
  isAuthenticated: boolean;
}

/**
 * Current session.
 *
 * A 401 is not an error to retry: it is the normal response for a visitor who is not
 * signed in. It is translated into `user: null` rather than letting TanStack Query keep
 * knocking on a closed door.
 *
 * Signing out remains a navigation: it must be able to end up at the OIDC provider to
 * close the remote session too.
 */
export function useSession(): SessionState {
  const { data, isPending } = useQuery({
    queryKey: queryKeys.session,
    queryFn: async () => {
      try {
        return await api.auth.me();
      } catch (error) {
        if (isUnauthorized(error)) {
          return null;
        }
        throw error;
      }
    },
    retry: false,
    staleTime: 60_000,
  });

  return {
    user: data ?? null,
    isPending,
    isAuthenticated: Boolean(data),
  };
}

function isUnauthorized(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'UNAUTHORIZED'
  );
}
