'use client';

import type { AddMember, MembershipRole, UpdateTenant } from '@open-wallet/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

export function useTenantInfo() {
  return useQuery({
    queryKey: queryKeys.tenant,
    queryFn: () => api.settings.tenant(),
  });
}

export function useMembers() {
  return useQuery({
    queryKey: queryKeys.members,
    queryFn: () => api.settings.members(),
  });
}

/**
 * The household name also shows in the sidebar, rendered by a server component: without
 * `refresh()`, the old name would stay there until the next full reload.
 */
export function useUpdateTenant() {
  const client = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: (input: UpdateTenant) => api.settings.updateTenant(input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.tenant });
      void client.invalidateQueries({ queryKey: queryKeys.session });
      router.refresh();
    },
  });
}

function useMembersMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const client = useQueryClient();

  return useMutation({
    mutationFn,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.members });
    },
  });
}

export function useAddMember() {
  return useMembersMutation((input: AddMember) => api.settings.addMember(input));
}

export function useUpdateMemberRole() {
  return useMembersMutation((input: { id: string; role: MembershipRole }) =>
    api.settings.updateMemberRole(input),
  );
}

export function useRemoveMember() {
  return useMembersMutation((id: string) => api.settings.removeMember({ id }));
}
