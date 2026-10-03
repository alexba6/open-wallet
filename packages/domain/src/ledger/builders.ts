import { addCents, assertCents } from '../money.js';
import { assertBalanced } from './balance.js';
import {
  type AccountRef,
  type BuiltTransaction,
  CATEGORY_KINDS,
  type LedgerEntryDraft,
  LedgerError,
  REAL_ACCOUNT_KINDS,
} from './types.js';

/** An allocation to a category. A negative amount denotes a refund. */
export interface AllocationLine {
  category: AccountRef;
  amountCents: number;
  memo?: string;
}

export interface SimpleTransactionInput {
  kind: 'EXPENSE' | 'INCOME';
  /** Real account debited or credited: checking, cash, credit card… */
  account: AccountRef;
  lines: readonly AllocationLine[];
}

function assertRealAccount(account: AccountRef, role: string): void {
  if (!REAL_ACCOUNT_KINDS.includes(account.kind)) {
    throw new LedgerError(
      `${role} must be a real account (ASSET or LIABILITY), got ${account.kind}.`,
    );
  }
}

function assertCategory(account: AccountRef): void {
  if (!CATEGORY_KINDS.includes(account.kind)) {
    throw new LedgerError(
      `A line must target a category (EXPENSE or INCOME), got ${account.kind} ` +
        `on account ${account.id}.`,
    );
  }
}

/**
 * Builds the entries of an expense or an income.
 *
 * The caller reasons in positive amounts and categories; the double entry is produced
 * here. Intended consequence: no client can submit unbalanced entries, since it never
 * submits any.
 *
 * A negative line in an expense expresses a refund — the case of a pharmacy receipt
 * partly covered by health insurance.
 */
export function buildSimpleTransaction(input: SimpleTransactionInput): BuiltTransaction {
  if (input.lines.length === 0) {
    throw new LedgerError('At least one line is required.');
  }

  assertRealAccount(input.account, 'The counterpart account');

  for (const line of input.lines) {
    assertCents(line.amountCents);
    assertCategory(line.category);
    if (line.category.id === input.account.id) {
      throw new LedgerError('A line cannot target the counterpart account.');
    }
  }

  // EXPENSE: the category is debited, the real account credited. INCOME: the reverse.
  const direction = input.kind === 'EXPENSE' ? 1 : -1;

  const categoryEntries: LedgerEntryDraft[] = input.lines.map((line, index) => ({
    accountId: line.category.id,
    amountCents: direction * line.amountCents,
    memo: line.memo,
    position: index,
  }));

  const total = addCents(...categoryEntries.map((entry) => entry.amountCents));
  if (total === 0) {
    throw new LedgerError('The lines add up to zero: nothing to record.');
  }

  const entries: LedgerEntryDraft[] = [
    ...categoryEntries,
    {
      accountId: input.account.id,
      amountCents: -total,
      position: categoryEntries.length,
    },
  ];

  assertBalanced(entries);

  return { entries, amountCents: Math.abs(total), kind: input.kind };
}

export interface TransferInput {
  from: AccountRef;
  to: AccountRef;
  amountCents: number;
}

/**
 * Builds a transfer between two real accounts.
 *
 * No EXPENSE or INCOME account is touched: it is *structurally* that a transfer does
 * not show up in expenses. This guarantee holds here without any code stating it.
 */
export function buildTransfer(input: TransferInput): BuiltTransaction {
  assertCents(input.amountCents);

  if (input.amountCents <= 0) {
    throw new LedgerError('The amount of a transfer must be strictly positive.');
  }

  if (input.from.id === input.to.id) {
    throw new LedgerError('A transfer needs two distinct accounts.');
  }

  assertRealAccount(input.from, 'The source account');
  assertRealAccount(input.to, 'The destination account');

  const entries: LedgerEntryDraft[] = [
    { accountId: input.to.id, amountCents: input.amountCents, position: 0 },
    { accountId: input.from.id, amountCents: -input.amountCents, position: 1 },
  ];

  assertBalanced(entries);

  return { entries, amountCents: input.amountCents, kind: 'TRANSFER' };
}

export interface OpeningBalanceInput {
  account: AccountRef;
  equityAccount: AccountRef;
  /** Negative for a liability account whose debt is being opened. */
  amountCents: number;
}

/**
 * Opening balance: the counterpart is an equity account.
 *
 * Without it, entering the opening balance of an account would mean either making up a
 * fictitious income — which would pollute the analyses — or writing an amount without a
 * counterpart, which the database refuses.
 */
export function buildOpeningBalance(input: OpeningBalanceInput): BuiltTransaction {
  assertCents(input.amountCents);

  if (input.amountCents === 0) {
    throw new LedgerError('A zero opening balance has nothing to record.');
  }

  assertRealAccount(input.account, 'The opened account');

  if (input.equityAccount.kind !== 'EQUITY') {
    throw new LedgerError(
      `The counterpart of an opening balance must be an EQUITY account, ` +
        `got ${input.equityAccount.kind}.`,
    );
  }

  const entries: LedgerEntryDraft[] = [
    { accountId: input.account.id, amountCents: input.amountCents, position: 0 },
    { accountId: input.equityAccount.id, amountCents: -input.amountCents, position: 1 },
  ];

  assertBalanced(entries);

  return { entries, amountCents: Math.abs(input.amountCents), kind: 'OPENING_BALANCE' };
}

export interface ReconciliationAdjustmentInput {
  /** Real account whose computed balance differs from the statement. */
  account: AccountRef;
  /** "Reconciliation difference" equity account (equity.rounding). */
  roundingAccount: AccountRef;
  /**
   * `statementBalance - computedBalance`, signed. Positive: the statement shows more
   * than we do.
   */
  differenceCents: number;
}

/**
 * Reconciliation difference: the counterpart is the dedicated equity account, never a
 * category.
 *
 * A reconciliation difference is neither an expense nor an income — filing it under a
 * category would skew the analyses of the month it was found in. Keeping it apart in
 * `equity.rounding` makes it visible without mixing it with the rest, exactly like
 * `equity.opening` for the opening balance.
 */
export function buildReconciliationAdjustment(
  input: ReconciliationAdjustmentInput,
): BuiltTransaction {
  assertCents(input.differenceCents);

  if (input.differenceCents === 0) {
    throw new LedgerError('No gap to correct.');
  }

  assertRealAccount(input.account, 'The reconciled account');

  if (input.roundingAccount.kind !== 'EQUITY') {
    throw new LedgerError(
      `The counterpart of an adjustment must be an EQUITY account, ` +
        `got ${input.roundingAccount.kind}.`,
    );
  }

  const entries: LedgerEntryDraft[] = [
    { accountId: input.account.id, amountCents: input.differenceCents, position: 0 },
    { accountId: input.roundingAccount.id, amountCents: -input.differenceCents, position: 1 },
  ];

  assertBalanced(entries);

  return { entries, amountCents: Math.abs(input.differenceCents), kind: 'ADJUSTMENT' };
}
