'use client';

import type { AccountKind, AccountNode, AccountWithBalance } from '@open-wallet/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

export interface AccountsQuery {
  kind?: AccountKind[];
  includeArchived?: boolean;
  withBalance?: boolean;
}

export function useAccounts(query: AccountsQuery = {}) {
  const input = {
    kind: query.kind,
    includeArchived: query.includeArchived ?? false,
    withBalance: query.withBalance ?? false,
  };

  return useQuery({
    queryKey: queryKeys.accounts(input),
    queryFn: () => api.accounts.list(input),
  });
}

/** Real accounts only — those money actually sits on. */
export function useRealAccounts(withBalance = false) {
  return useAccounts({ kind: ['ASSET', 'LIABILITY'], withBalance });
}

export function useAccount(id: string) {
  return useQuery({
    queryKey: queryKeys.accounts(id),
    queryFn: () => api.accounts.get({ id }),
    enabled: Boolean(id),
  });
}

export function useCategoryTree(includeArchived = false) {
  return useQuery({
    queryKey: [...queryKeys.categories, includeArchived],
    queryFn: () => api.accounts.categories({ includeArchived }),
  });
}

export interface FlatCategory {
  id: string;
  name: string;
  path: string;
  kind: AccountKind;
  depth: number;
  /** "Food › Groceries" — essential in a search list. */
  label: string;
  /** A parent category remains selectable, but it is flagged. */
  hasChildren: boolean;
}

/** Flattens the tree for selection lists, keeping the hierarchy readable. */
export function flattenCategories(nodes: AccountNode[] | undefined): FlatCategory[] {
  if (!nodes) {
    return [];
  }

  const rows: FlatCategory[] = [];

  const walk = (node: AccountNode, depth: number, prefix: string): void => {
    const label = prefix ? `${prefix} › ${node.name}` : node.name;

    rows.push({
      id: node.id,
      name: node.name,
      path: node.path,
      kind: node.kind,
      depth,
      label,
      hasChildren: node.children.length > 0,
    });

    for (const child of node.children) {
      walk(child, depth + 1, label);
    }
  };

  for (const node of nodes) {
    walk(node, 0, '');
  }

  return rows;
}

export type { AccountWithBalance };
