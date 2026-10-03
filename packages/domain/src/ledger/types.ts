/**
 * The five account natures of the unified chart of accounts. A "category" is an
 * account.
 */
export type AccountKind = 'ASSET' | 'LIABILITY' | 'INCOME' | 'EXPENSE' | 'EQUITY';

export type TransactionKind = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'ADJUSTMENT' | 'OPENING_BALANCE';

/** The bare minimum to reason about an account, without depending on Prisma. */
export interface AccountRef {
  id: string;
  kind: AccountKind;
}

/**
 * An entry, before persistence. Sign convention: debit > 0, credit < 0. Σ per
 * transaction = 0.
 */
export interface LedgerEntryDraft {
  accountId: string;
  amountCents: number;
  memo?: string;
  position: number;
}

export interface BuiltTransaction {
  entries: LedgerEntryDraft[];
  /** "Displayed" amount, always positive — the one used for sorting and filtering. */
  amountCents: number;
  kind: TransactionKind;
}

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerError';
  }
}

/** Accounts money actually sits on (as opposed to categories). */
export const REAL_ACCOUNT_KINDS: readonly AccountKind[] = ['ASSET', 'LIABILITY'];

/** Accounts displayed as "categories" in the interface. */
export const CATEGORY_KINDS: readonly AccountKind[] = ['EXPENSE', 'INCOME'];
