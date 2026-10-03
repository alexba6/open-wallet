import { type McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { AccountsService } from '../accounts/accounts.service.js';
import { BudgetsService } from '../budgets/budgets.service.js';
import { LedgerService } from '../ledger/application/ledger.service.js';
import type { AccessTokenIdentity } from '../oauth/oauth-tokens.service.js';
import { ProductsService } from '../products/products.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { money } from './mcp-tool.js';
import { flattenCategories, transactionView } from './read-tools.js';

const CONVENTIONS = `# open-wallet conventions

## Double entry
Every transaction is made of entries that sum to zero. Debit positive, credit negative.

- €45.90 card expense: expense category +4590, checking account −4590.
- €2,400 salary: checking account +240000, income category −240000.
- €500 transfer to savings: savings +50000, checking account −50000. No expense category is touched: a transfer is never an expense.
- A split expense has several category entries (for example groceries and pharmacy on the same receipt).

## Two families of accounts
- Real accounts: ASSET (checking, savings, cash, investments) and LIABILITY (credit card, loan).
- Categories: EXPENSE and INCOME, organized as a tree. Filtering on a category includes its subcategories.
- EQUITY: system accounts (opening balance, reconciliation differences), not to be used directly.

## Formats
- Amounts: integers in cents. A transaction always carries a positive amount; its type gives the direction (EXPENSE, INCOME, TRANSFER).
- Dates: YYYY-MM-DD, in the household's time zone.
- Statuses: DRAFT, PENDING, POSTED (in the books), VOID (cancelled).
`;

function json(uri: URL, value: unknown) {
  return {
    contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value) }],
  };
}

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

/**
 * MCP resources: context the user attaches to the conversation (`@` in Claude Code)
 * rather than actions the model triggers. Everything they contain remains available
 * through a tool, because not all clients expose them.
 */
@Injectable()
export class McpResources {
  constructor(
    private readonly accounts: AccountsService,
    private readonly budgets: BudgetsService,
    private readonly ledger: LedgerService,
    private readonly products: ProductsService,
    private readonly settings: SettingsService,
  ) {}

  register(server: McpServer, identity: AccessTokenIdentity): void {
    server.registerResource(
      'conventions',
      'openwallet://conventions',
      {
        title: 'Accounting conventions',
        description: 'Double entry, families of accounts, amount and date formats.',
        mimeType: 'text/markdown',
      },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: 'text/markdown', text: CONVENTIONS }],
      }),
    );

    server.registerResource(
      'household',
      'openwallet://household',
      {
        title: 'Connected household',
        description:
          'Name, currency and time zone of the household, role and permissions of this connection.',
        mimeType: 'application/json',
      },
      async (uri) =>
        json(uri, {
          ...(await this.settings.tenant()),
          role: identity.role,
          scopes: identity.scopes,
        }),
    );

    server.registerResource(
      'chart-of-accounts',
      'openwallet://chart-of-accounts',
      {
        title: 'Chart of accounts',
        description:
          'All real accounts and all categories with their identifiers: enough to filter or record without searching.',
        mimeType: 'application/json',
      },
      async (uri) => {
        const [real, categories] = await Promise.all([
          this.accounts.list({
            kind: ['ASSET', 'LIABILITY'],
            includeArchived: false,
            withBalance: true,
          }),
          this.accounts.categoryTree(false),
        ]);
        return json(uri, {
          accounts: real.map((account) => ({
            id: account.id,
            name: account.name,
            kind: account.kind,
            subtype: account.subtype,
            balance: money(account.balanceCents, account.currency),
          })),
          categories: flattenCategories(categories).map(({ id, label, kind }) => ({
            id,
            label,
            kind,
          })),
        });
      },
    );

    server.registerResource(
      'current-budgets',
      'openwallet://budgets/current',
      {
        title: 'Current budgets',
        description: 'Active budgets: allocated, spent, remaining and projected per category.',
        mimeType: 'application/json',
      },
      async (uri) => json(uri, await this.budgets.list(false)),
    );

    server.registerResource(
      'account',
      new ResourceTemplate('openwallet://accounts/{id}', { list: undefined }),
      {
        title: 'Account',
        description: 'An account or a category and its balance.',
        mimeType: 'application/json',
      },
      async (uri, variables) => json(uri, await this.accounts.get(single(variables.id))),
    );

    server.registerResource(
      'transaction',
      new ResourceTemplate('openwallet://transactions/{id}', { list: undefined }),
      {
        title: 'Transaction',
        description: 'A transaction and its entries.',
        mimeType: 'application/json',
      },
      async (uri, variables) =>
        json(uri, transactionView(await this.ledger.get(single(variables.id)))),
    );

    server.registerResource(
      'product',
      new ResourceTemplate('openwallet://products/{id}', { list: undefined }),
      {
        title: 'Product',
        description: 'A product and its price history.',
        mimeType: 'application/json',
      },
      async (uri, variables) => {
        const id = single(variables.id);
        const [product, history] = await Promise.all([
          this.products.get(id),
          this.products.priceHistory(id),
        ]);
        return json(uri, { ...product, priceHistory: history });
      },
    );
  }
}
