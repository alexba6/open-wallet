import { describe, expect, it } from 'vitest';
import { sumExpenseEntries } from './balance.js';
import {
  buildOpeningBalance,
  buildReconciliationAdjustment,
  buildSimpleTransaction,
  buildTransfer,
} from './builders.js';
import { type AccountRef, LedgerError } from './types.js';

const checking: AccountRef = { id: 'checking', kind: 'ASSET' };
const savings: AccountRef = { id: 'savings', kind: 'ASSET' };
const card: AccountRef = { id: 'card', kind: 'LIABILITY' };
const groceries: AccountRef = { id: 'groceries', kind: 'EXPENSE' };
const pharmacy: AccountRef = { id: 'pharmacy', kind: 'EXPENSE' };
const refunds: AccountRef = { id: 'refunds', kind: 'INCOME' };
const salary: AccountRef = { id: 'salary', kind: 'INCOME' };
const opening: AccountRef = { id: 'opening', kind: 'EQUITY' };
const rounding: AccountRef = { id: 'rounding', kind: 'EQUITY' };

const kindById = new Map<string, string>([
  ['checking', 'ASSET'],
  ['savings', 'ASSET'],
  ['card', 'LIABILITY'],
  ['groceries', 'EXPENSE'],
  ['pharmacy', 'EXPENSE'],
  ['refunds', 'INCOME'],
  ['salary', 'INCOME'],
  ['opening', 'EQUITY'],
  ['rounding', 'EQUITY'],
]);
const kindOf = (id: string) => kindById.get(id);

describe('buildSimpleTransaction — expense', () => {
  it('builds the double entry: €45.90 of groceries paid by card', () => {
    const built = buildSimpleTransaction({
      kind: 'EXPENSE',
      account: checking,
      lines: [{ category: groceries, amountCents: 4590 }],
    });

    expect(built.entries).toEqual([
      { accountId: 'groceries', amountCents: 4590, memo: undefined, position: 0 },
      { accountId: 'checking', amountCents: -4590, position: 1 },
    ]);
    expect(built.amountCents).toBe(4590);
  });

  it('splits an expense across several categories', () => {
    const built = buildSimpleTransaction({
      kind: 'EXPENSE',
      account: checking,
      lines: [
        { category: groceries, amountCents: 3000 },
        { category: pharmacy, amountCents: 1590 },
      ],
    });

    expect(built.entries.at(-1)).toEqual({
      accountId: 'checking',
      amountCents: -4590,
      position: 2,
    });
    expect(built.amountCents).toBe(4590);
  });

  it('handles a receipt partly refunded by health insurance', () => {
    // €32 of pharmacy, €18 refunded, €14 debited.
    const built = buildSimpleTransaction({
      kind: 'EXPENSE',
      account: checking,
      lines: [
        { category: pharmacy, amountCents: 3200 },
        { category: refunds, amountCents: -1800 },
      ],
    });

    expect(built.entries).toEqual([
      { accountId: 'pharmacy', amountCents: 3200, memo: undefined, position: 0 },
      { accountId: 'refunds', amountCents: -1800, memo: undefined, position: 1 },
      { accountId: 'checking', amountCents: -1400, position: 2 },
    ]);
    expect(built.amountCents).toBe(1400);
  });

  it('accepts a liability account as counterpart (credit card)', () => {
    const built = buildSimpleTransaction({
      kind: 'EXPENSE',
      account: card,
      lines: [{ category: groceries, amountCents: 4590 }],
    });

    expect(built.entries.at(-1)?.accountId).toBe('card');
  });

  it('refuses a category as counterpart', () => {
    expect(() =>
      buildSimpleTransaction({
        kind: 'EXPENSE',
        account: groceries,
        lines: [{ category: pharmacy, amountCents: 100 }],
      }),
    ).toThrow(LedgerError);
  });

  it('refuses a line targeting a real account', () => {
    expect(() =>
      buildSimpleTransaction({
        kind: 'EXPENSE',
        account: checking,
        lines: [{ category: savings, amountCents: 100 }],
      }),
    ).toThrow(LedgerError);
  });

  it('refuses a zero total', () => {
    expect(() =>
      buildSimpleTransaction({
        kind: 'EXPENSE',
        account: checking,
        lines: [
          { category: pharmacy, amountCents: 1000 },
          { category: refunds, amountCents: -1000 },
        ],
      }),
    ).toThrow(LedgerError);
  });
});

describe('buildSimpleTransaction — income', () => {
  it('builds the double entry: €2,400 salary', () => {
    const built = buildSimpleTransaction({
      kind: 'INCOME',
      account: checking,
      lines: [{ category: salary, amountCents: 240_000 }],
    });

    expect(built.entries).toEqual([
      { accountId: 'salary', amountCents: -240_000, memo: undefined, position: 0 },
      { accountId: 'checking', amountCents: 240_000, position: 1 },
    ]);
  });
});

describe('buildTransfer', () => {
  it('builds the double entry: €500 from checking to savings', () => {
    const built = buildTransfer({ from: checking, to: savings, amountCents: 50_000 });

    expect(built.entries).toEqual([
      { accountId: 'savings', amountCents: 50_000, position: 0 },
      { accountId: 'checking', amountCents: -50_000, position: 1 },
    ]);
    expect(built.kind).toBe('TRANSFER');
  });

  it('touches no EXPENSE account — the structural guarantee', () => {
    const built = buildTransfer({ from: checking, to: savings, amountCents: 50_000 });

    expect(sumExpenseEntries(built.entries, kindOf)).toBe(0);
  });

  it('refuses a transfer to the same account', () => {
    expect(() => buildTransfer({ from: checking, to: checking, amountCents: 100 })).toThrow(
      LedgerError,
    );
  });

  it('refuses a transfer to a category', () => {
    expect(() => buildTransfer({ from: checking, to: groceries, amountCents: 100 })).toThrow(
      LedgerError,
    );
  });

  it('refuses a negative or zero amount', () => {
    expect(() => buildTransfer({ from: checking, to: savings, amountCents: 0 })).toThrow(
      LedgerError,
    );
    expect(() => buildTransfer({ from: checking, to: savings, amountCents: -100 })).toThrow(
      LedgerError,
    );
  });
});

describe('buildOpeningBalance', () => {
  it('backs the opening balance with equity', () => {
    const built = buildOpeningBalance({
      account: checking,
      equityAccount: opening,
      amountCents: 123_456,
    });

    expect(built.entries).toEqual([
      { accountId: 'checking', amountCents: 123_456, position: 0 },
      { accountId: 'opening', amountCents: -123_456, position: 1 },
    ]);
    expect(built.kind).toBe('OPENING_BALANCE');
  });

  it('accepts a negative balance for an existing debt', () => {
    const built = buildOpeningBalance({
      account: card,
      equityAccount: opening,
      amountCents: -45_000,
    });

    expect(built.amountCents).toBe(45_000);
  });

  it('refuses a counterpart that is not EQUITY', () => {
    expect(() =>
      buildOpeningBalance({ account: checking, equityAccount: savings, amountCents: 100 }),
    ).toThrow(LedgerError);
  });
});

describe('sumExpenseEntries', () => {
  it('measures "what was spent" without counting refunds as expenses', () => {
    const built = buildSimpleTransaction({
      kind: 'EXPENSE',
      account: checking,
      lines: [
        { category: pharmacy, amountCents: 3200 },
        { category: refunds, amountCents: -1800 },
      ],
    });

    // The expense stays €32: the refund is an income, not a negative expense. That is
    // what makes a "health" budget trackable.
    expect(sumExpenseEntries(built.entries, kindOf)).toBe(3200);
  });
});

describe('buildReconciliationAdjustment', () => {
  it('the statement shows more than the computation: the account is debited, rounding credited', () => {
    const built = buildReconciliationAdjustment({
      account: checking,
      roundingAccount: rounding,
      differenceCents: 350,
    });

    expect(built.entries).toEqual([
      { accountId: 'checking', amountCents: 350, position: 0 },
      { accountId: 'rounding', amountCents: -350, position: 1 },
    ]);
    expect(built.amountCents).toBe(350);
    expect(built.kind).toBe('ADJUSTMENT');
  });

  it('the statement shows less than the computation: the account is credited', () => {
    const built = buildReconciliationAdjustment({
      account: checking,
      roundingAccount: rounding,
      differenceCents: -120,
    });

    expect(built.entries[0]).toEqual({ accountId: 'checking', amountCents: -120, position: 0 });
  });

  it('refuses a zero gap: nothing to correct', () => {
    expect(() =>
      buildReconciliationAdjustment({
        account: checking,
        roundingAccount: rounding,
        differenceCents: 0,
      }),
    ).toThrow(LedgerError);
  });

  it('refuses a counterpart that is not EQUITY', () => {
    expect(() =>
      buildReconciliationAdjustment({
        account: checking,
        roundingAccount: savings,
        differenceCents: 100,
      }),
    ).toThrow(LedgerError);
  });

  it('refuses a reconciled account that is not real', () => {
    expect(() =>
      buildReconciliationAdjustment({
        account: groceries,
        roundingAccount: rounding,
        differenceCents: 100,
      }),
    ).toThrow(LedgerError);
  });
});
