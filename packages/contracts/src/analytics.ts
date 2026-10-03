import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Cents, IsoDate, Uuid } from './primitives';

/** A point of the net worth curve, one per day — never a day without a row. */
export const NetWorthPoint = z.object({
  onDate: IsoDate,
  assetsCents: Cents,
  /** Negative when the household is in debt — same convention as an account balance. */
  liabilitiesCents: Cents,
  netCents: Cents,
});

export const NetWorthSummary = z.object({
  current: NetWorthPoint,
  /** Net worth 30 days ago — `null` if the history does not go back that far. */
  netCents30dAgo: Cents.nullable(),
  spentThisMonthCents: Cents,
  incomeThisMonthCents: Cents,
});

export const CategorySpending = z.object({
  categoryId: Uuid,
  name: z.string(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  amountCents: Cents,
});

/**
 * What a category weighs over the period, at any depth of the tree.
 *
 * Two totals, and the whole screen rests on the distinction: `own` is what was recorded
 * on this exact category, `subtree` adds its descendants. A parent category displays
 * its `subtree`; the gap with its `own` is what sleeps at the root instead of being
 * allocated.
 *
 * Neither name nor hue here: the screen already holds the tree through
 * `accounts.categories` and only needs the amounts to hook onto it.
 */
export const CategoryTotal = z.object({
  categoryId: Uuid,
  ownCents: Cents,
  subtreeCents: Cents,
  /** Entries recorded on this exact category. */
  ownCount: z.number().int(),
  subtreeCount: z.number().int(),
});

export const MonthlySpending = z.object({
  /** `YYYY-MM`. */
  month: z.string(),
  spentCents: Cents,
  incomeCents: Cents,
});

export const AccountBalancePoint = z.object({
  onDate: IsoDate,
  balanceCents: Cents,
});

/**
 * A node of the flow diagram.
 *
 * `pivot` is the central "Income" node. It exists because the ledger does *not*
 * attribute an expense to a particular income source — money is fungible. Making every
 * source converge on a pivot before redistributing says exactly that, whereas direct
 * source → category links would invent an attribution nothing justifies.
 */
export const CashFlowNode = z.object({
  id: z.string(),
  label: z.string(),
  group: z.enum(['income', 'pivot', 'expense', 'savings']),
  amountCents: Cents,
  /** Hue of the category; `null` on synthetic nodes (pivot, savings). */
  color: z.string().nullable(),
  /**
   * Can the node be expanded? True as soon as the account has children in the chart of
   * accounts.
   */
  hasChildren: z.boolean(),
});

export const CashFlowLink = z.object({
  source: z.string(),
  target: z.string(),
  amountCents: Cents,
});

/** A link of the breadcrumb, from the highest ancestor to the displayed category. */
export const CashFlowCrumb = z.object({ id: Uuid, label: z.string() });

/**
 * Balance sheet of the period — `null` as soon as one has gone down into a category.
 *
 * "Savings" only makes sense at the root: inside "Food", the question is no longer what
 * is left at the end of the month but how a total is split. Making the field nullable
 * tells the client so far better than zeros it would have to learn not to display.
 */
export const CashFlowSummary = z.object({
  incomeCents: Cents,
  expenseCents: Cents,
  /** Positive when the month yields savings, negative when it draws on them. */
  savingsCents: Cents,
});

export const CashFlow = z.object({
  nodes: z.array(CashFlowNode),
  links: z.array(CashFlowLink),
  /**
   * Empty on the overview; otherwise the chain of ancestors, displayed category
   * included.
   */
  trail: z.array(CashFlowCrumb),
  summary: CashFlowSummary.nullable(),
});

const DateRange = z.object({ from: IsoDate.optional(), to: IsoDate.optional() });

export type NetWorthPoint = z.infer<typeof NetWorthPoint>;
export type NetWorthSummary = z.infer<typeof NetWorthSummary>;
export type CategorySpending = z.infer<typeof CategorySpending>;
export type CategoryTotal = z.infer<typeof CategoryTotal>;
export type MonthlySpending = z.infer<typeof MonthlySpending>;
export type AccountBalancePoint = z.infer<typeof AccountBalancePoint>;
export type CashFlowNode = z.infer<typeof CashFlowNode>;
export type CashFlowLink = z.infer<typeof CashFlowLink>;
export type CashFlowCrumb = z.infer<typeof CashFlowCrumb>;
export type CashFlowSummary = z.infer<typeof CashFlowSummary>;
export type CashFlow = z.infer<typeof CashFlow>;

export const analyticsContract = {
  summary: oc
    .route({
      method: 'GET',
      path: '/analytics/summary',
      summary: 'Current net worth and expenses of the month',
      tags: ['analytics'],
    })
    .output(NetWorthSummary),

  netWorth: oc
    .route({
      method: 'GET',
      path: '/analytics/net-worth',
      summary: 'Net worth curve, one point per day',
      tags: ['analytics'],
    })
    .input(DateRange)
    .output(z.array(NetWorthPoint)),

  spendingByCategory: oc
    .route({
      method: 'GET',
      path: '/analytics/spending/by-category',
      summary: 'Expense breakdown by top-level category',
      tags: ['analytics'],
    })
    .input(DateRange)
    .output(z.array(CategorySpending)),

  categoryTotals: oc
    .route({
      method: 'GET',
      path: '/analytics/categories/totals',
      summary: 'What each category weighs over the period, at any depth',
      tags: ['analytics'],
    })
    .input(DateRange)
    .output(z.array(CategoryTotal)),

  spendingMonthly: oc
    .route({
      method: 'GET',
      path: '/analytics/spending/monthly',
      summary: 'Expenses and income by month',
      tags: ['analytics'],
    })
    .input(z.object({ months: z.coerce.number().int().min(1).max(36).default(12) }))
    .output(z.array(MonthlySpending)),

  cashFlow: oc
    .route({
      method: 'GET',
      path: '/analytics/cash-flow',
      summary: 'Cash flow: income sources to spending categories and savings',
      tags: ['analytics'],
    })
    // `rootId` recentres the diagram on a category and its subcategories.
    .input(DateRange.extend({ rootId: Uuid.optional() }))
    .output(CashFlow),

  accountBalance: oc
    .route({
      method: 'GET',
      path: '/analytics/accounts/{accountId}/balance',
      summary: 'Balance curve of an account, one point per day',
      tags: ['analytics'],
    })
    .input(DateRange.extend({ accountId: Uuid }))
    .output(z.array(AccountBalancePoint)),
};
