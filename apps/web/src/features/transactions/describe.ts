import type { TransactionDetail } from '@open-wallet/contracts';

/** A category touched by the transaction, with what it takes to colour it. */
export interface TouchedCategory {
  /**
   * The identifier of the entry, not that of the account: a split may target the same
   * category twice, and the line is what is unique.
   */
  entryId: string;
  name: string;
  color: string | null;
}

export interface TransactionSummary {
  /** Categories touched, in entry order. */
  categories: TouchedCategory[];
  /** Real accounts touched: one for an expense, two for a transfer. */
  accounts: string[];
  /**
   * Signed amount for display: negative when money goes out.
   *
   * It is read from the entries on real accounts, not from `kind`: that is the only
   * value that stays right for a partially refunded receipt.
   */
  signedCents: number;
}

/** A row ready for display: the transaction, and what was inferred from it. */
export interface TransactionRow {
  transaction: TransactionDetail;
  summary: TransactionSummary;
}

const REAL = new Set(['ASSET', 'LIABILITY']);
const CATEGORY = new Set(['EXPENSE', 'INCOME']);

export function describeTransaction(transaction: TransactionDetail): TransactionSummary {
  const categories: TouchedCategory[] = [];
  const accounts: string[] = [];
  let signedCents = 0;

  for (const entry of transaction.entries) {
    const kind = entry.account?.kind;

    if (kind && CATEGORY.has(kind)) {
      categories.push({
        entryId: entry.id,
        name: entry.account?.name ?? '—',
        color: entry.account?.color ?? null,
      });
    }

    if (kind && REAL.has(kind)) {
      accounts.push(entry.account?.name ?? '—');
      signedCents += entry.amountCents;
    }
  }

  // A transfer moves money without any leaving: the sum of the entries on real accounts
  // is zero, so the gross amount is displayed.
  if (transaction.kind === 'TRANSFER') {
    signedCents = transaction.amountCents;
  }

  return { categories, accounts, signedCents };
}
