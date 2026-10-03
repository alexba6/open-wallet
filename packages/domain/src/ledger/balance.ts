import { addCents, assertCents } from '../money.js';
import { type LedgerEntryDraft, LedgerError } from './types.js';

/**
 * Checks the central invariant before reaching the database.
 *
 * The PostgreSQL trigger is the safeguard that never lies; this one exists to turn a
 * data entry error into an explicit 400 rather than a 500 raised from a `RAISE
 * EXCEPTION`. Both are necessary: the first protects the data, the second protects the
 * user.
 */
export function assertBalanced(entries: readonly LedgerEntryDraft[]): void {
  if (entries.length < 2) {
    throw new LedgerError(`A transaction needs at least two entries (${entries.length} provided).`);
  }

  for (const entry of entries) {
    assertCents(entry.amountCents);
    if (entry.amountCents === 0) {
      throw new LedgerError(`Zero entry on account ${entry.accountId}.`);
    }
  }

  const total = addCents(...entries.map((entry) => entry.amountCents));
  if (total !== 0) {
    throw new LedgerError(`Unbalanced entries: the sum is ${total}, expected 0.`);
  }
}

/**
 * Sum of the entries on EXPENSE accounts.
 *
 * This is the definition of "what was spent". Since a transfer touches no EXPENSE
 * account, it is excluded by construction, without any `excludeTransfers` filter to
 * think of — or forget.
 */
export function sumExpenseEntries(
  entries: readonly LedgerEntryDraft[],
  kindOf: (accountId: string) => string | undefined,
): number {
  return entries
    .filter((entry) => kindOf(entry.accountId) === 'EXPENSE')
    .reduce((total, entry) => total + entry.amountCents, 0);
}
