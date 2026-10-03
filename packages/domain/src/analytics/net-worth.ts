import { assertCents } from '../money.js';

export interface AccountBalance {
  kind: 'ASSET' | 'LIABILITY';
  balanceCents: number;
  excludeFromNetWorth?: boolean;
}

export interface NetWorth {
  assetsCents: number;
  /** Negative when the household is in debt — same convention as the displayed balance. */
  liabilitiesCents: number;
  netCents: number;
}

/**
 * Net worth: sum of the real balances, a debt already being a negative number in this
 * convention.
 *
 * Extracted here so that the Accounts screen, the dashboard and the snapshot rebuild
 * all compute the same thing — otherwise they would inevitably end up diverging from
 * one special case to the next.
 */
export function computeNetWorth(accounts: readonly AccountBalance[]): NetWorth {
  let assetsCents = 0;
  let liabilitiesCents = 0;

  for (const account of accounts) {
    if (account.excludeFromNetWorth) {
      continue;
    }

    assertCents(account.balanceCents);

    if (account.kind === 'ASSET') {
      assetsCents += account.balanceCents;
    } else {
      liabilitiesCents += account.balanceCents;
    }
  }

  return { assetsCents, liabilitiesCents, netCents: assetsCents + liabilitiesCents };
}
