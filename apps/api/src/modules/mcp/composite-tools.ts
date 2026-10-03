import { Injectable } from '@nestjs/common';
import {
  AllocationLine,
  Cents,
  IsoDate,
  ReceiptItemInput,
  TransactionFilters,
  Uuid,
} from '@open-wallet/contracts';
import { receiptLineTotalCents } from '@open-wallet/domain';
import { ORPCError } from '@orpc/nest';
import { z } from 'zod';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { AnalyticsService } from '../analytics/analytics.service.js';
import { BudgetsService } from '../budgets/budgets.service.js';
import { LedgerService } from '../ledger/application/ledger.service.js';
import { MerchantsService } from '../merchants/merchants.service.js';
import { ProductsService } from '../products/products.service.js';
import { ReceiptItemsService } from '../products/receipt-items.service.js';
import { defineTool, type McpToolDefinition, money } from './mcp-tool.js';
import { flattenCategories, transactionView } from './read-tools.js';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const CREATES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const OVERWRITES = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Date tolerance window for spotting a probable duplicate. */
const DUPLICATE_WINDOW_DAYS = 3;

/** Lowercase, without accents or punctuation: "Café" and "cafe" are equivalent. */
export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim();
}

/** Relevance of a label for a query: 0 if no word matches. */
export function matchScore(query: string, label: string): number {
  const q = normalize(query);
  const l = normalize(label);
  if (!q || !l) {
    return 0;
  }
  if (l === q) {
    return 100;
  }
  if (l.startsWith(q)) {
    return 80;
  }
  if (l.includes(q)) {
    return 60;
  }
  const words = q.split(' ');
  const found = words.filter((word) => l.includes(word)).length;
  return found === 0 ? 0 : Math.round((40 * found) / words.length);
}

function shiftIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function errorMessage(error: unknown): string {
  return error instanceof ORPCError || error instanceof Error ? error.message : String(error);
}

const BulkItem = z.object({
  kind: z.enum(['EXPENSE', 'INCOME']),
  accountId: Uuid,
  bookedAt: IsoDate,
  description: z.string().min(1).max(300),
  note: z.string().max(2000).optional(),
  lines: z.array(AllocationLine).min(1),
});

/**
 * Composite tools: what an assistant does better in one call than in ten.
 *
 * Bulk operations preview by default (`dryRun`): the model first shows what is about to
 * happen, the user confirms, then it replays the call with `dryRun: false`.
 */
@Injectable()
export class CompositeTools {
  constructor(
    private readonly accounts: AccountsService,
    private readonly analytics: AnalyticsService,
    private readonly budgets: BudgetsService,
    private readonly ledger: LedgerService,
    private readonly merchants: MerchantsService,
    private readonly products: ProductsService,
    private readonly receiptItems: ReceiptItemsService,
  ) {}

  private userId(): string {
    return RequestContextStorage.requireUserId();
  }

  definitions(): McpToolDefinition[] {
    return [
      defineTool({
        name: 'find',
        title: 'Find an account, category, merchant or product',
        description:
          'Finds identifiers from an approximate name ("savings", "groceries", "semi-skimmed milk"), ignoring accents and case. Use before recording anything rather than guessing an identifier.',
        scope: 'wallet:read',
        covers: [],
        inputSchema: {
          query: z.string().min(1).max(100),
          types: z
            .array(z.enum(['account', 'category', 'merchant', 'product']))
            .optional()
            .describe('Default: all.'),
          limit: z.number().int().min(1).max(30).optional().describe('Default: 10.'),
        },
        annotations: READ_ONLY,
        handler: async (input) => {
          const types = new Set(input.types ?? ['account', 'category', 'merchant', 'product']);
          const [accounts, tree, merchants, products] = await Promise.all([
            types.has('account')
              ? this.accounts.list({
                  kind: ['ASSET', 'LIABILITY'],
                  includeArchived: false,
                  withBalance: false,
                })
              : [],
            types.has('category') ? this.accounts.categoryTree(false) : [],
            types.has('merchant') ? this.merchants.list({ search: input.query, limit: 50 }) : [],
            types.has('product') ? this.products.list({ search: input.query, limit: 50 }) : [],
          ]);

          const candidates = [
            ...accounts.map((account) => ({
              type: 'account',
              id: account.id,
              label: account.name,
              kind: account.kind,
              score: matchScore(input.query, account.name),
            })),
            ...flattenCategories(tree).map((category) => ({
              type: 'category',
              id: category.id,
              label: category.label,
              kind: category.kind,
              score: Math.max(
                matchScore(input.query, category.name),
                matchScore(input.query, category.label) - 5,
              ),
            })),
            ...merchants.map((merchant) => ({
              type: 'merchant',
              id: merchant.id,
              label: merchant.name,
              kind: 'MERCHANT',
              // Found by the database, possibly through an alias: it matches.
              score: Math.max(
                matchScore(input.query, merchant.name),
                ...merchant.aliases.map((alias) => matchScore(input.query, alias) - 5),
                30,
              ),
            })),
            ...products.map((product) => ({
              type: 'product',
              id: product.id,
              label: product.brand
                ? `${product.canonicalLabel} (${product.brand})`
                : product.canonicalLabel,
              kind: product.unit,
              // The database search has already filtered: a returned product matches.
              score: Math.max(matchScore(input.query, product.canonicalLabel), 30),
            })),
          ];

          return candidates
            .filter((candidate) => candidate.score > 0)
            .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
            .slice(0, input.limit ?? 10);
        },
      }),

      defineTool({
        name: 'record_purchase',
        title: 'Record a purchase with its items',
        description:
          'Records an expense and the details of its receipt in one call. The amount is the sum of the items (quantity × unit price − discount), unless `totalCents` is given (the total printed on the receipt, which prevails). Each item targets an existing product (`productId`) or names one (`productLabel`). If recording the items fails, the expense is cancelled.',
        scope: 'wallet:write',
        covers: [],
        inputSchema: {
          accountId: Uuid.describe('Paying account (see find or list_accounts).'),
          categoryId: Uuid.describe('Expense category (see find or get_category_tree).'),
          bookedAt: IsoDate,
          description: z.string().min(1).max(300).describe('Store or receipt label.'),
          note: z.string().max(2000).optional(),
          totalCents: Cents.optional().describe('Receipt total, if it differs from the sum.'),
          items: z.array(ReceiptItemInput).min(1).max(300),
        },
        annotations: CREATES,
        handler: async (input) => {
          const computed = input.items.reduce((sum, item) => sum + receiptLineTotalCents(item), 0);
          const amountCents = input.totalCents ?? computed;

          const transaction = await this.ledger.create(
            {
              kind: 'EXPENSE',
              accountId: input.accountId,
              bookedAt: input.bookedAt,
              description: input.description,
              note: input.note,
              status: 'POSTED',
              lines: [{ categoryId: input.categoryId, amountCents }],
            },
            this.userId(),
          );

          try {
            const items = await this.receiptItems.replace(transaction.id, input.items);
            return {
              transaction: transactionView(transaction),
              items: items.length,
              itemsTotal: money(computed),
              ...(computed !== amountCents
                ? { warning: `The item total (${money(computed)}) differs from the receipt.` }
                : {}),
            };
          } catch (error) {
            // No expense without its items: undo what has just been done.
            await this.ledger.remove(transaction.id, this.userId());
            throw error;
          }
        },
      }),

      defineTool({
        name: 'bulk_create_transactions',
        title: 'Record a list of transactions',
        description:
          'Records several expenses or incomes at once, for example the lines of a statement. By default (`dryRun: true`) nothing is written: the response flags probable duplicates (same account, same amount, same type, date within ±3 days). Show this summary to the user, then call again with `dryRun: false`. Probable duplicates are then skipped, unless `includeDuplicates: true`.',
        scope: 'wallet:write',
        covers: [],
        inputSchema: {
          transactions: z.array(BulkItem).min(1).max(200),
          dryRun: z.boolean().default(true),
          includeDuplicates: z.boolean().default(false),
        },
        annotations: CREATES,
        handler: async (input) => {
          const report: { status: string; [key: string]: unknown }[] = [];
          for (const [index, item] of input.transactions.entries()) {
            const amountCents = item.lines.reduce((sum, line) => sum + line.amountCents, 0);
            const existing = await this.ledger.list(
              TransactionFilters.parse({
                accountIds: [item.accountId],
                kinds: [item.kind],
                from: shiftIso(item.bookedAt, -DUPLICATE_WINDOW_DAYS),
                to: shiftIso(item.bookedAt, DUPLICATE_WINDOW_DAYS),
                amountMin: amountCents,
                amountMax: amountCents,
                statuses: ['DRAFT', 'PENDING', 'POSTED'],
                limit: 3,
              }),
            );
            const duplicates = existing.items.map((t) => ({
              id: t.id,
              date: t.bookedAt,
              description: t.description,
            }));
            const isDuplicate = duplicates.length > 0;
            const entry = {
              index,
              date: item.bookedAt,
              description: item.description,
              amount: money(amountCents),
              probableDuplicateOf: duplicates,
            };

            if (input.dryRun || (isDuplicate && !input.includeDuplicates)) {
              report.push({ ...entry, status: isDuplicate ? 'duplicate' : 'ready' });
              continue;
            }

            try {
              const created = await this.ledger.create(
                { ...item, status: 'POSTED' },
                this.userId(),
              );
              report.push({ ...entry, status: 'created', id: created.id });
            } catch (error) {
              report.push({ ...entry, status: 'error', error: errorMessage(error) });
            }
          }

          const count = (status: string) => report.filter((r) => r.status === status).length;
          return {
            dryRun: input.dryRun,
            summary: {
              ready: count('ready'),
              duplicates: count('duplicate'),
              created: count('created'),
              errors: count('error'),
            },
            items: report,
          };
        },
      }),

      defineTool({
        name: 'bulk_recategorize',
        title: 'Recategorize transactions',
        description:
          'Moves several transactions to the same category. Only applies to expenses and incomes with a single category: a split transaction is reported, not modified. By default (`dryRun: true`), shows what would change without writing anything.',
        scope: 'wallet:write',
        covers: [],
        inputSchema: {
          transactionIds: z.array(Uuid).min(1).max(100),
          categoryId: Uuid.describe('Target category (see find or get_category_tree).'),
          dryRun: z.boolean().default(true),
        },
        annotations: OVERWRITES,
        handler: async (input) => {
          const report: { status: string; [key: string]: unknown }[] = [];
          for (const id of input.transactionIds) {
            try {
              const transaction = await this.ledger.get(id);
              const categories = transaction.entries.filter(
                (e) => e.account?.kind === 'EXPENSE' || e.account?.kind === 'INCOME',
              );
              const real = transaction.entries.find(
                (e) => e.account?.kind === 'ASSET' || e.account?.kind === 'LIABILITY',
              );
              const base = {
                id,
                date: transaction.bookedAt,
                description: transaction.description,
                from: categories.map((e) => e.account?.name).join(', '),
              };

              if (
                (transaction.kind !== 'EXPENSE' && transaction.kind !== 'INCOME') ||
                categories.length !== 1 ||
                !real
              ) {
                report.push({
                  ...base,
                  status: 'skipped',
                  reason: 'Split, or neither an expense nor an income.',
                });
                continue;
              }
              if (categories[0]?.accountId === input.categoryId) {
                report.push({ ...base, status: 'unchanged' });
                continue;
              }
              if (input.dryRun) {
                report.push({ ...base, status: 'would_change' });
                continue;
              }
              await this.ledger.update(
                {
                  id,
                  accountId: real.accountId,
                  lines: [{ categoryId: input.categoryId, amountCents: transaction.amountCents }],
                },
                this.userId(),
              );
              report.push({ ...base, status: 'changed' });
            } catch (error) {
              report.push({ id, status: 'error', error: errorMessage(error) });
            }
          }
          return { dryRun: input.dryRun, items: report };
        },
      }),

      defineTool({
        name: 'compare_periods',
        title: 'Compare two periods',
        description:
          'Compares amounts per category between two periods (this month against the previous one, this year against the last…), sorted by largest difference. `level: "top"` (default) sticks to top-level categories.',
        scope: 'wallet:read',
        covers: [],
        inputSchema: {
          current: z.object({ from: IsoDate, to: IsoDate }),
          previous: z.object({ from: IsoDate, to: IsoDate }),
          level: z.enum(['top', 'all']).optional(),
          limit: z.number().int().min(1).max(100).optional().describe('Default: 20.'),
        },
        annotations: READ_ONLY,
        handler: async (input) => {
          const [current, previous, tree] = await Promise.all([
            this.analytics.categoryTotals(input.current),
            this.analytics.categoryTotals(input.previous),
            this.accounts.categoryTree(true),
          ]);
          const categories = flattenCategories(tree).filter(
            (c) => (input.level ?? 'top') === 'all' || c.parentId === null,
          );
          const now = new Map(current.map((row) => [row.categoryId, row.subtreeCents]));
          const before = new Map(previous.map((row) => [row.categoryId, row.subtreeCents]));

          const rows = categories
            .map((category) => {
              const a = now.get(category.id) ?? 0;
              const b = before.get(category.id) ?? 0;
              return {
                category: category.label,
                kind: category.kind,
                currentCents: a,
                previousCents: b,
                deltaCents: a - b,
                current: money(a),
                previous: money(b),
                delta: money(a - b),
                deltaPercent: b === 0 ? null : Math.round(((a - b) / Math.abs(b)) * 1000) / 10,
              };
            })
            .filter((row) => row.currentCents !== 0 || row.previousCents !== 0)
            .sort((x, y) => Math.abs(y.deltaCents) - Math.abs(x.deltaCents));

          const total = (kind: string, key: 'currentCents' | 'previousCents') =>
            rows
              .filter((r) => r.kind === kind && (input.level ?? 'top') === 'top')
              .reduce((sum, r) => sum + r[key], 0);

          return {
            ...((input.level ?? 'top') === 'top'
              ? {
                  totals: {
                    expenses: {
                      current: money(total('EXPENSE', 'currentCents')),
                      previous: money(total('EXPENSE', 'previousCents')),
                    },
                    income: {
                      current: money(total('INCOME', 'currentCents')),
                      previous: money(total('INCOME', 'previousCents')),
                    },
                  },
                }
              : {}),
            categories: rows.slice(0, input.limit ?? 20),
          };
        },
      }),

      defineTool({
        name: 'check_budget_impact',
        title: 'Effect of an expense on budgets',
        description:
          'Before committing to an expense, tells for each active budget covering this category (or one of its parent categories) how much would be left, and whether the line would be overspent.',
        scope: 'wallet:read',
        covers: [],
        inputSchema: {
          categoryId: Uuid.describe('Category of the planned expense.'),
          amountCents: Cents.describe('Planned amount, in cents.'),
        },
        annotations: READ_ONLY,
        handler: async (input) => {
          const [budgets, tree] = await Promise.all([
            this.budgets.list(false),
            this.accounts.categoryTree(true),
          ]);
          const parents = new Map(flattenCategories(tree).map((c) => [c.id, c.parentId]));
          const chain = new Set<string>();
          for (let id: string | null | undefined = input.categoryId; id; id = parents.get(id)) {
            chain.add(id);
          }

          const impacts = budgets.flatMap((budget) =>
            budget.lines
              .filter((line) => chain.has(line.accountId))
              .map((line) => {
                const after = line.remainingCents - input.amountCents;
                return {
                  budget: budget.name,
                  period: `${budget.currentPeriodFrom} → ${budget.currentPeriodTo}`,
                  category: line.accountName,
                  allocated: money(line.amountCents),
                  remainingBefore: money(line.remainingCents),
                  remainingAfter: money(after),
                  remainingAfterCents: after,
                  over: after < 0,
                };
              }),
          );

          return impacts.length > 0
            ? { impacts }
            : { impacts, note: 'No active budget covers this category.' };
        },
      }),
    ];
  }
}
