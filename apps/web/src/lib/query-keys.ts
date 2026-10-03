/**
 * TanStack Query cache keys, centralized.
 *
 * Defining them here rather than across components avoids the invalidation that misses
 * its target because an array differed by one element.
 */
export const queryKeys = {
  health: ['health'] as const,
  session: ['session'] as const,
  authProviders: ['auth', 'providers'] as const,
  tenant: ['settings', 'tenant'] as const,
  members: ['settings', 'members'] as const,
  accounts: (scope?: unknown) => ['accounts', scope ?? null] as const,
  categories: ['categories'] as const,
  transactions: (filters: unknown) => ['transactions', filters] as const,
  analyticsSummary: ['analytics', 'summary'] as const,
  netWorth: (range: unknown) => ['analytics', 'net-worth', range] as const,
  spendingByCategory: (range: unknown) => ['analytics', 'spending-by-category', range] as const,
  categoryTotals: (range: unknown) => ['analytics', 'category-totals', range] as const,
  spendingMonthly: (months: number) => ['analytics', 'spending-monthly', months] as const,
  cashFlow: (range: unknown) => ['analytics', 'cash-flow', range] as const,
  accountBalance: (accountId: string, range: unknown) =>
    ['analytics', 'account-balance', accountId, range] as const,
  reconciliations: (accountId: string) => ['reconciliations', accountId] as const,
  products: (filters: unknown) => ['products', filters] as const,
  // Under the `products` prefix: invalidating the catalogue also refreshes product
  // pages and histories.
  product: (id: string) => ['products', 'detail', id] as const,
  priceHistory: (id: string) => ['products', 'price-history', id] as const,
  receiptItems: (transactionId: string) => ['receipt-items', transactionId] as const,
  oauthRequest: (id: string) => ['oauth', 'request', id] as const,
  connectedApps: ['oauth', 'grants'] as const,
  mcpEndpoints: ['oauth', 'endpoints'] as const,
} as const;
