import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { OAuthScope } from '@open-wallet/contracts';
import { z } from 'zod';

/** A ready-made user message: the prompt merely starts the work. */
function ask(text: string) {
  return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] };
}

function previousMonth(month: string): string {
  const [year, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, '0')}`;
}

function monthBounds(month: string): { from: string; to: string } {
  const [year, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/**
 * MCP prompts: recurring tasks, ready to run. Claude Code exposes them as `/` commands,
 * claude.ai in its menu. A prompt that leads to writes is only offered with the write
 * scope.
 */
export function registerPrompts(server: McpServer, scopes: ReadonlySet<OAuthScope>): void {
  if (!scopes.has('wallet:read')) {
    return;
  }

  server.registerPrompt(
    'monthly-review',
    {
      title: 'Monthly review',
      description:
        'Expenses, income, savings and budgets for a month, compared with the previous one.',
      argsSchema: {
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .optional()
          .describe('Month as YYYY-MM. Default: the current month.'),
      },
    },
    ({ month }) => {
      const current = month ?? new Date().toISOString().slice(0, 7);
      const now = monthBounds(current);
      const before = monthBounds(previousMonth(current));
      return ask(
        `Review my finances for ${current}.
1. get_summary for net worth and how it changed.
2. compare_periods between ${now.from}–${now.to} and ${before.from}–${before.to}: which categories moved the most?
3. list_budgets: which budgets are overspent or about to be?
4. search_transactions over ${now.from}–${now.to}, sorted by amount descending, to quote the largest expenses.
End with three findings and one or two concrete suggestions. Quote the formatted amounts.`,
      );
    },
  );

  if (!scopes.has('wallet:write')) {
    return;
  }

  server.registerPrompt(
    'log-receipt',
    {
      title: 'Record a receipt',
      description: 'Records a till receipt, item by item, from a photo or a text.',
      argsSchema: {
        account: z
          .string()
          .optional()
          .describe('Paying account, for example "card" or "checking".'),
      },
    },
    ({ account }) =>
      ask(
        `I am going to give you a till receipt (photo or text). Record it in open-wallet:
1. Read the store, the date, each item (label, quantity, unit price, discount) and the total.
2. Use find to look up the paying account${account ? ` ("${account}")` : ''} and the best matching category; for each item, look for the existing product before naming a new one.
3. Show me the summary and wait for my approval.
4. Once approved, record everything with record_purchase, passing the receipt total in totalCents.`,
      ),
  );

  server.registerPrompt(
    'categorize-drafts',
    {
      title: 'Categorize drafts',
      description: 'Suggests a category for each draft transaction, then applies it.',
    },
    () =>
      ask(
        `Review my draft transactions:
1. search_transactions with statuses ["DRAFT"].
2. get_category_tree, then suggest a category for each one from its label and amount, as a table.
3. Once I approve, group them by category and apply with bulk_recategorize (first as a dryRun, then for real), then set them to POSTED with update_transaction.`,
      ),
  );

  server.registerPrompt(
    'reconcile',
    {
      title: 'Reconcile an account',
      description:
        'Checks an account against its statement balance and looks for the source of any gap.',
      argsSchema: {
        account: z.string().describe('Account name, for example "checking account".'),
        balance: z.string().describe('Statement balance, for example "1,234.56".'),
        date: z.string().describe('Statement date (YYYY-MM-DD).'),
      },
    },
    ({ account, balance, date }) =>
      ask(
        `Reconcile "${account}" with my statement: balance of ${balance} on ${date}.
1. Look up the account with find, then reconcile_account (amount converted to cents).
2. If there is a gap, look for its source with search_transactions over the last few weeks: duplicate, omission, mistyped amount.
3. Suggest corrections. Only use adjust_reconciliation as a last resort, and only with my approval.`,
      ),
  );
}
