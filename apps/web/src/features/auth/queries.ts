'use client';

import type { AuthProviders, SessionUser } from '@open-wallet/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

/**
 * Sign-in methods actually available.
 *
 * `staleTime: Infinity`: they only change when the API restarts with its configuration.
 * Asking for them again every time the sign-in screen mounts would teach nothing new.
 */
export function useAuthProviders() {
  return useQuery<AuthProviders>({
    queryKey: queryKeys.authProviders,
    queryFn: () => api.auth.providers(),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
}

export function useLogin() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (credentials: { email: string; password: string }) => api.auth.login(credentials),
    onSuccess: (user: SessionUser) => {
      // The session comes back in the response: putting it in the cache avoids a `me`
      // round trip right after, and hence an empty screen in between.
      client.setQueryData(queryKeys.session, user);
    },
  });
}

export function useChangePassword() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (input: { currentPassword?: string; newPassword: string }) =>
      api.auth.changePassword(input),
    onSuccess: () => {
      // `hasPassword` has just changed on an account that had none.
      void client.invalidateQueries({ queryKey: queryKeys.session });
    },
  });
}

/**
 * Error message of an oRPC call, to display as is.
 *
 * The API already writes messages meant for the user — "Too many attempts", "This
 * account does not belong to any household". Rewriting them here would make two sources
 * to keep in agreement; only the case where there is nothing to display is replaced.
 */
export function authErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) {
      return message;
    }
  }

  return fallback;
}
