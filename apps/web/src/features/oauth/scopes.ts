import type { OAuthScope } from '@open-wallet/contracts';

/**
 * What each scope allows, from the user's point of view: they consent to actions, not
 * to technical identifiers.
 */
export const SCOPE_LABEL: Record<OAuthScope, { title: string; description: string }> = {
  'wallet:read': {
    title: 'View',
    description: 'Accounts, transactions, budgets, products and analysis.',
  },
  'wallet:write': {
    title: 'Record and edit',
    description: 'Create, correct or delete transactions, accounts, budgets and products.',
  },
  'household:admin': {
    title: 'Administer the household',
    description: 'Rename the household, add or remove members, change their roles.',
  },
};

/** Short label, for the badges in the list of applications. */
export const SCOPE_SHORT: Record<OAuthScope, string> = {
  'wallet:read': 'Read',
  'wallet:write': 'Write',
  'household:admin': 'Administration',
};
