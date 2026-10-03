import { Injectable } from '@nestjs/common';
import {
  type AccountNode,
  IsoDate,
  type TransactionDetail,
  TransactionFilters,
  TransactionKind,
  TransactionStatus,
  Uuid,
} from '@open-wallet/contracts';
import { z } from 'zod';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { AnalyticsService } from '../analytics/analytics.service.js';
import { AuditService } from '../audit/audit.service.js';
import { BudgetsService } from '../budgets/budgets.service.js';
import { LedgerService } from '../ledger/application/ledger.service.js';
import { ProductsService } from '../products/products.service.js';
import { ReceiptItemsService } from '../products/receipt-items.service.js';
import { ReconciliationsService } from '../reconciliations/reconciliations.service.js';
import { SavedViewsService } from '../saved-views/saved-views.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { TagsService } from '../tags/tags.service.js';
import { defineTool, type McpToolDefinition, money } from './mcp-tool.js';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

const DateRange = {
  from: IsoDate.optional().describe('Start date, included (YYYY-MM-DD).'),
  to: IsoDate.optional().describe('End date, included (YYYY-MM-DD). Default: today.'),
};

/** A transaction, reduced to what a model reads and quotes. */
export function transactionView(transaction: TransactionDetail) {
  return {
    id: transaction.id,
    date: transaction.bookedAt,
    description: transaction.description,
    note: transaction.note,
    kind: transaction.kind,
    status: transaction.status,
    amountCents: transaction.amountCents,
    amount: money(transaction.amountCents, transaction.currency),
    merchantId: transaction.merchantId,
    // One line per account touched: the real account and the category or categories
    // (several when split). Debit positive, credit negative.
    entries: transaction.entries.map((entry) => ({
      accountId: entry.accountId,
      account: entry.account?.name,
      accountKind: entry.account?.kind,
      amountCents: entry.amountCents,
      memo: entry.memo,
    })),
  };
}

/** The category tree flattened, with the readable path of each one. */
export function flattenCategories(
  nodes: readonly AccountNode[],
  parentLabel?: string,
): {
  id: string;
  name: string;
  label: string;
  kind: string;
  parentId: string | null;
  archived: boolean;
}[] {
  return nodes.flatMap((node) => {
    const label = parentLabel ? `${parentLabel} › ${node.name}` : node.name;
    return [
      {
        id: node.id,
        name: node.name,
        label,
        kind: node.kind,
        parentId: node.parentId,
        archived: node.isArchived,
      },
      ...flattenCategories(node.children, label),
    ];
  });
}

/**
 * Read tools.
 *
 * Input schemas are written for a language model, not copied from the contract: the API
 * filters accept query-string shapes (`?kind=ASSET`) that translate poorly to JSON
 * Schema. When a contract schema exists, the input goes back through it to apply its
 * defaults.
 *
 * Responses give each amount twice: in cents (the exact value, to reuse in a call) and
 * formatted (to quote to the user).
 */
@Injectable()
export class ReadTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditService,
    private readonly budgets: BudgetsService,
    private readonly ledger: LedgerService,
    private readonly products: ProductsService,
    private readonly receiptItems: ReceiptItemsService,
    private readonly reconciliations: ReconciliationsService,
    private readonly savedViews: SavedViewsService,
    private readonly settings: SettingsService,
    private readonly tags: TagsService,
  ) {}

  /** Category names by identifier, to make aggregates readable. */
  private async categoryLabels(): Promise<Map<string, string>> {
    const tree = await this.accounts.categoryTree(true);
    return new Map(flattenCategories(tree).map((category) => [category.id, category.label]));
  }

  definitions(): McpToolDefinition[] {
    return [
      // ── Context ────────────────────────────────────────────────────────
      defineTool({
        name: 'whoami',
        title: 'Connected account and household',
        description:
          'Tells which user and which household this connection acts for, with the currency, time zone and granted permissions. Call it first if the context is unclear.',
        scope: 'wallet:read',
        covers: ['auth.me', 'settings.tenant'],
        inputSchema: {},
        annotations: READ_ONLY,
        handler: async (_input, identity) => {
          const [user, tenant] = await Promise.all([
            this.prisma.system.user.findUniqueOrThrow({
              where: { id: identity.userId },
              select: { email: true, displayName: true },
            }),
            this.settings.tenant(),
          ]);
          return {
            user: { email: user.email, displayName: user.displayName },
            household: tenant,
            role: identity.role,
            scopes: identity.scopes,
            conventions:
              'Amounts in cents (integers), dates as YYYY-MM-DD. An expense and a transfer are distinct: a transfer touches no expense category.',
          };
        },
      }),

      defineTool({
        name: 'list_members',
        title: 'Household members',
        description: 'Lists the household members with their role.',
        scope: 'wallet:read',
        covers: ['settings.members'],
        inputSchema: {},
        annotations: READ_ONLY,
        handler: async () => this.settings.members(),
      }),

      // ── Accounts and categories ───────────────────────────────────────────────
      defineTool({
        name: 'list_accounts',
        title: 'Accounts and balances',
        description:
          "Lists the household's real accounts (checking, savings, cash, cards, loans…) with their balance. Expense and income categories are not included: see get_category_tree.",
        scope: 'wallet:read',
        covers: ['accounts.list'],
        inputSchema: {
          includeArchived: z
            .boolean()
            .optional()
            .describe('Include archived accounts. Default: no.'),
          asOf: IsoDate.optional().describe('Balance on this date (YYYY-MM-DD). Default: today.'),
        },
        annotations: READ_ONLY,
        handler: async (input) => {
          const accounts = await this.accounts.list({
            kind: ['ASSET', 'LIABILITY'],
            includeArchived: input.includeArchived ?? false,
            withBalance: true,
            asOf: input.asOf,
          });
          return accounts.map((account) => ({
            id: account.id,
            name: account.name,
            kind: account.kind,
            subtype: account.subtype,
            institution: account.institution,
            archived: account.isArchived,
            excludeFromNetWorth: account.excludeFromNetWorth,
            balanceCents: account.balanceCents,
            balance: money(account.balanceCents, account.currency),
          }));
        },
      }),

      defineTool({
        name: 'get_account',
        title: 'Account details',
        description:
          'Details of a real account or a category, with its current balance (for a category: the total of its entries).',
        scope: 'wallet:read',
        covers: ['accounts.get'],
        inputSchema: { id: Uuid.describe('Identifier of the account or category.') },
        annotations: READ_ONLY,
        handler: async (input) => {
          const account = await this.accounts.get(input.id);
          return { ...account, balance: money(account.balanceCents, account.currency) };
        },
      }),

      defineTool({
        name: 'get_category_tree',
        title: 'Expense and income categories',
        description:
          'All categories (expenses and income), flattened, with their identifier and readable path ("Food › Groceries"). Needed to filter or split by category.',
        scope: 'wallet:read',
        covers: ['accounts.categories'],
        inputSchema: {
          includeArchived: z
            .boolean()
            .optional()
            .describe('Include archived categories. Default: no.'),
        },
        annotations: READ_ONLY,
        handler: async (input) =>
          flattenCategories(await this.accounts.categoryTree(input.includeArchived ?? false)),
      }),

      // ── Transactions ────────────────────────────────────────────────────
      defineTool({
        name: 'search_transactions',
        title: 'Search transactions',
        description:
          'Searches transactions by period, account, category, merchant, payment method, tag, type, status, text or amount, from most recent to oldest. Results are paginated: pass `nextCursor` back for more.',
        scope: 'wallet:read',
        covers: ['transactions.list'],
        inputSchema: {
          ...DateRange,
          accountIds: z.array(Uuid).optional().describe('Real accounts (see list_accounts).'),
          categoryIds: z
            .array(Uuid)
            .optional()
            .describe('Categories; their subcategories are included.'),
          kinds: z
            .array(TransactionKind)
            .optional()
            .describe('EXPENSE, INCOME, TRANSFER, ADJUSTMENT, OPENING_BALANCE.'),
          merchantIds: z.array(Uuid).optional().describe('Merchants (see list_merchants).'),
          paymentMethodIds: z
            .array(Uuid)
            .optional()
            .describe('Payment methods (see list_payment_methods).'),
          tagIds: z.array(Uuid).optional().describe('Tags (see list_tags).'),
          search: z.string().max(200).optional().describe('Text to look for in the label.'),
          statuses: z
            .array(TransactionStatus)
            .optional()
            .describe('DRAFT, PENDING, POSTED, VOID. Default: POSTED and PENDING.'),
          amountMinCents: z.number().int().optional().describe('Minimum amount, in cents.'),
          amountMaxCents: z.number().int().optional().describe('Maximum amount, in cents.'),
          sortBy: z
            .enum(['bookedAt', 'amountCents', 'description'])
            .optional()
            .describe('Sort field. Default: date.'),
          order: z.enum(['asc', 'desc']).optional().describe('Default: desc.'),
          limit: z.number().int().min(1).max(100).optional().describe('Default: 25.'),
          cursor: z.string().optional().describe('`nextCursor` from the previous page.'),
        },
        annotations: READ_ONLY,
        handler: async (input) => {
          const filters = TransactionFilters.parse({
            from: input.from,
            to: input.to,
            accountIds: input.accountIds,
            categoryIds: input.categoryIds,
            kinds: input.kinds,
            merchantIds: input.merchantIds,
            paymentMethodIds: input.paymentMethodIds,
            tagIds: input.tagIds,
            search: input.search,
            statuses: input.statuses,
            amountMin: input.amountMinCents,
            amountMax: input.amountMaxCents,
            sortBy: input.sortBy,
            order: input.order,
            limit: input.limit ?? 25,
            cursor: input.cursor,
          });
          const page = await this.ledger.list(filters);
          return {
            totalCount: page.totalCount,
            nextCursor: page.nextCursor,
            items: page.items.map(transactionView),
          };
        },
      }),

      defineTool({
        name: 'get_transaction',
        title: 'Transaction details',
        description:
          'A transaction with all its entries (accounts and categories touched), its tags and, if any, the receipt items.',
        scope: 'wallet:read',
        covers: ['transactions.get', 'receiptItems.list', 'tags.forTransaction'],
        inputSchema: { id: Uuid.describe('Transaction identifier.') },
        annotations: READ_ONLY,
        handler: async (input) => {
          const [transaction, items, tags] = await Promise.all([
            this.ledger.get(input.id),
            this.receiptItems.list(input.id),
            this.tags.forTransaction(input.id),
          ]);
          return {
            ...transactionView(transaction),
            tags: tags.map((tag) => ({ id: tag.id, name: tag.name })),
            receiptItems: items.map((item) => ({
              label: item.rawLabel,
              productId: item.productId,
              product: item.product?.canonicalLabel ?? null,
              quantity: item.quantity,
              unitPriceCents: item.unitPriceCents,
              discountCents: item.discountCents,
              totalCents: item.totalCents,
              total: money(item.totalCents, transaction.currency),
            })),
          };
        },
      }),

      // ── Analyses ────────────────────────────────────────────────────────
      defineTool({
        name: 'get_summary',
        title: 'Household overview',
        description:
          'Current net worth and its change over 30 days, expenses and income of the current month.',
        scope: 'wallet:read',
        covers: ['analytics.summary'],
        inputSchema: {},
        annotations: READ_ONLY,
        handler: async () => {
          const summary = await this.analytics.summary();
          return {
            ...summary,
            netWorth: money(summary.current.netCents),
            spentThisMonth: money(summary.spentThisMonthCents),
            incomeThisMonth: money(summary.incomeThisMonthCents),
          };
        },
      }),

      defineTool({
        name: 'get_net_worth_history',
        title: 'Net worth over time',
        description:
          'Net worth day by day (assets, liabilities, net) over a period. For a long period the response is sampled: one point per week beyond 120 days.',
        scope: 'wallet:read',
        covers: ['analytics.netWorth'],
        inputSchema: DateRange,
        annotations: READ_ONLY,
        handler: async (input) => sample(await this.analytics.netWorth(input)),
      }),

      defineTool({
        name: 'get_account_balance_history',
        title: 'Account balance over time',
        description:
          'Balance of an account day by day over a period, sampled weekly beyond 120 days.',
        scope: 'wallet:read',
        covers: ['analytics.accountBalance'],
        inputSchema: { accountId: Uuid.describe('Account (see list_accounts).'), ...DateRange },
        annotations: READ_ONLY,
        handler: async (input) => sample(await this.analytics.accountBalance(input)),
      }),

      defineTool({
        name: 'get_spending_by_category',
        title: 'Expenses by top-level category',
        description:
          'Breakdown of the period’s expenses across top-level categories, transfers excluded.',
        scope: 'wallet:read',
        covers: ['analytics.spendingByCategory'],
        inputSchema: DateRange,
        annotations: READ_ONLY,
        handler: async (input) =>
          (await this.analytics.spendingByCategory(input)).map((row) => ({
            ...row,
            amount: money(row.amountCents),
          })),
      }),

      defineTool({
        name: 'get_category_totals',
        title: 'Total for each category',
        description:
          'What each category weighs over the period, at any depth: `own` for the category alone, `subtree` with its subcategories. Categories with no activity are omitted.',
        scope: 'wallet:read',
        covers: ['analytics.categoryTotals'],
        inputSchema: DateRange,
        annotations: READ_ONLY,
        handler: async (input) => {
          const [totals, labels] = await Promise.all([
            this.analytics.categoryTotals(input),
            this.categoryLabels(),
          ]);
          return totals
            .filter((row) => row.subtreeCount > 0)
            .map((row) => ({
              categoryId: row.categoryId,
              category: labels.get(row.categoryId) ?? row.categoryId,
              ownCents: row.ownCents,
              subtreeCents: row.subtreeCents,
              subtree: money(row.subtreeCents),
              ownCount: row.ownCount,
              subtreeCount: row.subtreeCount,
            }));
        },
      }),

      defineTool({
        name: 'get_monthly_spending',
        title: 'Expenses and income by month',
        description: 'Expenses and income for each of the last months, transfers excluded.',
        scope: 'wallet:read',
        covers: ['analytics.spendingMonthly'],
        inputSchema: {
          months: z.number().int().min(1).max(36).optional().describe('Default: 12.'),
        },
        annotations: READ_ONLY,
        handler: async (input) =>
          (await this.analytics.spendingMonthly(input.months ?? 12)).map((row) => ({
            ...row,
            spent: money(row.spentCents),
            income: money(row.incomeCents),
          })),
      }),

      defineTool({
        name: 'get_cash_flow',
        title: 'Cash flow',
        description:
          'Where the money comes from and where it goes over the period: income sources, spending categories, savings. `rootId` recentres on a category and its subcategories.',
        scope: 'wallet:read',
        covers: ['analytics.cashFlow'],
        inputSchema: {
          ...DateRange,
          rootId: Uuid.optional().describe('Category to expand (see get_category_tree).'),
        },
        annotations: READ_ONLY,
        handler: async (input) => this.analytics.cashFlow(input),
      }),

      // ── Budgets and reconciliations ───────────────────────────────────────────
      defineTool({
        name: 'list_budgets',
        title: 'Budgets',
        description:
          'Household budgets with, for the current period, the allocated, spent and remaining amounts and the end-of-period projection per category.',
        scope: 'wallet:read',
        covers: ['budgets.list'],
        inputSchema: {
          includeInactive: z.boolean().optional().describe('Include paused budgets. Default: no.'),
        },
        annotations: READ_ONLY,
        handler: async (input) => this.budgets.list(input.includeInactive ?? false),
      }),

      defineTool({
        name: 'get_budget',
        title: 'Budget details',
        description: 'A budget and its lines for the current period.',
        scope: 'wallet:read',
        covers: ['budgets.get'],
        inputSchema: { id: Uuid.describe('Budget identifier (see list_budgets).') },
        annotations: READ_ONLY,
        handler: async (input) => this.budgets.get(input.id),
      }),

      defineTool({
        name: 'list_reconciliations',
        title: 'Reconciliations of an account',
        description:
          'History of an account’s reconciliations with its statements: statement balance, computed balance, gap.',
        scope: 'wallet:read',
        covers: ['reconciliations.list'],
        inputSchema: { accountId: Uuid.describe('Account (see list_accounts).') },
        annotations: READ_ONLY,
        handler: async (input) => this.reconciliations.list(input.accountId),
      }),

      // ── Products and prices ───────────────────────────────────────────────────
      defineTool({
        name: 'search_products',
        title: 'Search products',
        description:
          'Purchased products (a catalogue built from receipts), with the last price paid and the price per kilo or litre.',
        scope: 'wallet:read',
        covers: ['products.list'],
        inputSchema: {
          search: z.string().max(200).optional().describe('Text to look for in the name.'),
          limit: z.number().int().min(1).max(200).optional().describe('Default: 50.'),
        },
        annotations: READ_ONLY,
        handler: async (input) =>
          this.products.list({ search: input.search, limit: input.limit ?? 50 }),
      }),

      defineTool({
        name: 'get_product',
        title: 'Product details',
        description: 'A product, its unit of measure and its last purchase.',
        scope: 'wallet:read',
        covers: ['products.get'],
        inputSchema: { id: Uuid.describe('Product identifier.') },
        annotations: READ_ONLY,
        handler: async (input) => this.products.get(input.id),
      }),

      defineTool({
        name: 'get_price_history',
        title: 'Price history of a product',
        description:
          'All purchases of a product with their price, and the comparison between stores (the cheapest at its last price is flagged).',
        scope: 'wallet:read',
        covers: ['products.priceHistory'],
        inputSchema: { id: Uuid.describe('Product identifier.') },
        annotations: READ_ONLY,
        handler: async (input) => this.products.priceHistory(input.id),
      }),

      // ── Divers ──────────────────────────────────────────────────────────
      defineTool({
        name: 'list_saved_views',
        title: 'Saved views',
        description: 'Transaction filters saved by the user or shared with the household.',
        scope: 'wallet:read',
        covers: ['savedViews.list'],
        inputSchema: {},
        annotations: READ_ONLY,
        handler: async () => this.savedViews.list(RequestContextStorage.requireUserId()),
      }),

      defineTool({
        name: 'get_audit_log',
        title: 'Audit log',
        description:
          'Who created, modified or deleted what in the household, from most recent to oldest, with the details of changed fields. Paginated with `nextCursor`.',
        scope: 'wallet:read',
        covers: ['audit.list'],
        inputSchema: {
          entityType: z
            .string()
            .max(60)
            .optional()
            .describe('Filter by type: Transaction, Account, Budget, Product, Membership…'),
          limit: z.number().int().min(1).max(100).optional().describe('Default: 25.'),
          cursor: z.string().optional().describe('`nextCursor` from the previous page.'),
        },
        annotations: READ_ONLY,
        handler: async (input) =>
          this.audit.list({
            entityType: input.entityType,
            cursor: input.cursor,
            limit: input.limit ?? 25,
          }),
      }),
    ];
  }
}

/**
 * A long daily series would drown the model's context: beyond 120 points, keep one
 * point per week, plus the last one.
 */
function sample<T>(points: readonly T[]): T[] {
  if (points.length <= 120) {
    return [...points];
  }
  const kept = points.filter((_point, index) => index % 7 === 0);
  const last = points.at(-1);
  if (last !== undefined && kept.at(-1) !== last) {
    kept.push(last);
  }
  return kept;
}
