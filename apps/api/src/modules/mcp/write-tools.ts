import { Injectable } from '@nestjs/common';
import {
  AddMember,
  Cents,
  CreateAccount,
  CreateBudget,
  CreateProduct,
  CreateSavedView,
  CreateTransaction,
  CreateTransfer,
  IsoDate,
  MembershipRole,
  ReplaceReceiptItems,
  UpdateAccount,
  UpdateBudget,
  UpdateProduct,
  UpdateTenant,
  UpdateTransaction,
  Uuid,
} from '@open-wallet/contracts';
import { z } from 'zod';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { BudgetsService } from '../budgets/budgets.service.js';
import { LedgerService } from '../ledger/application/ledger.service.js';
import { ProductsService } from '../products/products.service.js';
import { ReceiptItemsService } from '../products/receipt-items.service.js';
import { ReconciliationsService } from '../reconciliations/reconciliations.service.js';
import { SavedViewsService } from '../saved-views/saved-views.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { defineTool, type McpToolDefinition } from './mcp-tool.js';
import { transactionView } from './read-tools.js';

/**
 * Annotations of the write tools (MCP specification).
 *
 * `destructiveHint` is true as soon as a tool overwrites or deletes: Claude then asks
 * for the user's approval. A creation, or an archival that can be undone, is merely
 * additive.
 */
const CREATES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const REVERSIBLE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const OVERWRITES = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
} as const;
const DELETES = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const LINES_HELP =
  '`lines`: one line per category (see get_category_tree), `amountCents` positive for an expense in an expense category; several lines split the transaction; a negative line expresses a refund.';

/**
 * Write tools.
 *
 * Input schemas are exactly those of the oRPC contract: a tool accepts precisely what
 * the API accepts, and invariants are checked by the same services, then by the
 * database (balanced entries, household isolation). Each write is logged with the `mcp
 * · <client>` channel.
 */
@Injectable()
export class WriteTools {
  constructor(
    private readonly accounts: AccountsService,
    private readonly budgets: BudgetsService,
    private readonly ledger: LedgerService,
    private readonly products: ProductsService,
    private readonly receiptItems: ReceiptItemsService,
    private readonly reconciliations: ReconciliationsService,
    private readonly savedViews: SavedViewsService,
    private readonly settings: SettingsService,
  ) {}

  private userId(): string {
    return RequestContextStorage.requireUserId();
  }

  definitions(): McpToolDefinition[] {
    return [
      // ── Transactions ────────────────────────────────────────────────────
      defineTool({
        name: 'create_transaction',
        title: 'Record an expense or an income',
        description: `Records an expense (EXPENSE) or an income (INCOME) on a real account (\`accountId\`, see list_accounts), on \`bookedAt\`. ${LINES_HELP} Status POSTED by default; DRAFT for a draft to validate. To move money between two accounts of the household, use create_transfer.`,
        scope: 'wallet:write',
        covers: ['transactions.create'],
        inputSchema: CreateTransaction.shape,
        annotations: CREATES,
        handler: async (input) => transactionView(await this.ledger.create(input, this.userId())),
      }),

      defineTool({
        name: 'create_transfer',
        title: 'Record a transfer',
        description:
          'Transfer between two real accounts of the household (checking to savings, card repayment…). Never counted as an expense. `amountCents` strictly positive.',
        scope: 'wallet:write',
        covers: ['transactions.transfer'],
        inputSchema: CreateTransfer.shape,
        annotations: CREATES,
        handler: async (input) => transactionView(await this.ledger.transfer(input, this.userId())),
      }),

      defineTool({
        name: 'update_transaction',
        title: 'Edit a transaction',
        description: `Edits a transaction: date, label, note, status, merchant. Providing \`lines\` (and \`accountId\`) entirely rewrites its entries. ${LINES_HELP} For a transfer: \`fromAccountId\`, \`toAccountId\`, \`amountCents\`.`,
        scope: 'wallet:write',
        covers: ['transactions.update'],
        inputSchema: UpdateTransaction.extend({ id: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => transactionView(await this.ledger.update(input, this.userId())),
      }),

      defineTool({
        name: 'delete_transaction',
        title: 'Delete a transaction',
        description:
          'Archives a transaction and deletes its entries: balances no longer count it. Confirm with the user.',
        scope: 'wallet:write',
        covers: ['transactions.remove'],
        inputSchema: { id: Uuid },
        annotations: DELETES,
        handler: async (input) => this.ledger.remove(input.id, this.userId()),
      }),

      defineTool({
        name: 'set_receipt_items',
        title: 'Record the items of a receipt',
        description:
          "Replaces the item list of an expense (till receipt). Each item targets an existing product (`productId`, see search_products) or names a product (`productLabel`), created if it does not exist. `unitPriceCents` is the displayed price before discount, `discountCents` the line's discount. Feeds the price history.",
        scope: 'wallet:write',
        covers: ['receiptItems.replace'],
        inputSchema: ReplaceReceiptItems.extend({ transactionId: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => this.receiptItems.replace(input.transactionId, input.items),
      }),

      // ── Accounts and categories ───────────────────────────────────────────────
      defineTool({
        name: 'create_account',
        title: 'Create an account or a category',
        description:
          'Creates a real account (kind ASSET or LIABILITY, optionally with an opening balance) or a category (kind EXPENSE or INCOME, under a `parentId` for a subcategory).',
        scope: 'wallet:write',
        covers: ['accounts.create'],
        inputSchema: CreateAccount.shape,
        annotations: CREATES,
        handler: async (input) => this.accounts.create(input, this.userId()),
      }),

      defineTool({
        name: 'update_account',
        title: 'Edit an account or a category',
        description: 'Renames, moves (`parentId`), recolours or reorders an account or a category.',
        scope: 'wallet:write',
        covers: ['accounts.update'],
        inputSchema: UpdateAccount.extend({ id: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => this.accounts.update(input),
      }),

      defineTool({
        name: 'archive_account',
        title: 'Archive an account or a category',
        description:
          'Archives (or unarchives with `archived: false`) an account or a category: it disappears from lists, its history remains.',
        scope: 'wallet:write',
        covers: ['accounts.archive'],
        inputSchema: { id: Uuid, archived: z.boolean().default(true) },
        annotations: REVERSIBLE,
        handler: async (input) => this.accounts.archive(input.id, input.archived),
      }),

      // ── Budgets ─────────────────────────────────────────────────────────
      defineTool({
        name: 'create_budget',
        title: 'Create a budget',
        description:
          'Creates a budget (monthly, quarterly or yearly) with one line per expense category: allocated amount in cents, `rollover` to carry over what is left.',
        scope: 'wallet:write',
        covers: ['budgets.create'],
        inputSchema: CreateBudget.shape,
        annotations: CREATES,
        handler: async (input) => this.budgets.create(input),
      }),

      defineTool({
        name: 'update_budget',
        title: 'Edit a budget',
        description:
          'Renames, pauses (`isActive: false`) or rewrites the lines of a budget (providing `lines` replaces all lines).',
        scope: 'wallet:write',
        covers: ['budgets.update'],
        inputSchema: UpdateBudget.extend({ id: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => this.budgets.update(input),
      }),

      defineTool({
        name: 'delete_budget',
        title: 'Delete a budget',
        description: 'Deletes a budget and its lines. Confirm with the user.',
        scope: 'wallet:write',
        covers: ['budgets.remove'],
        inputSchema: { id: Uuid },
        annotations: DELETES,
        handler: async (input) => this.budgets.remove(input.id),
      }),

      // ── Rapprochements ──────────────────────────────────────────────────
      defineTool({
        name: 'reconcile_account',
        title: 'Reconcile an account with a statement',
        description:
          'Checks the balance of a bank statement (`statementBalanceCents` on `statementDate`) against the computed balance. Returns the gap; a zero gap closes the reconciliation.',
        scope: 'wallet:write',
        covers: ['reconciliations.create'],
        inputSchema: { accountId: Uuid, statementDate: IsoDate, statementBalanceCents: Cents },
        annotations: CREATES,
        handler: async (input) => this.reconciliations.create(input),
      }),

      defineTool({
        name: 'adjust_reconciliation',
        title: 'Post the reconciliation gap',
        description:
          'Generates the adjustment entry that absorbs the gap of an open reconciliation. Use only after looking for the cause of the gap, and with the user’s approval.',
        scope: 'wallet:write',
        covers: ['reconciliations.adjust'],
        inputSchema: { id: Uuid },
        annotations: OVERWRITES,
        handler: async (input) => this.reconciliations.adjust(input.id),
      }),

      // ── Products ──────────────────────────────────────────────────────────────
      defineTool({
        name: 'create_product',
        title: 'Create a product',
        description:
          'Adds a product to the catalogue, with its unit (UNIT, KILOGRAM, GRAM, LITER, MILLILITER) and size, to compare prices per kilo or litre.',
        scope: 'wallet:write',
        covers: ['products.create'],
        inputSchema: CreateProduct.shape,
        annotations: CREATES,
        handler: async (input) => this.products.create(input),
      }),

      defineTool({
        name: 'update_product',
        title: 'Edit a product',
        description: 'Renames a product or corrects its brand, unit or size.',
        scope: 'wallet:write',
        covers: ['products.update'],
        inputSchema: UpdateProduct.extend({ id: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => this.products.update(input),
      }),

      defineTool({
        name: 'merge_products',
        title: 'Merge two products',
        description:
          'Merges a duplicate product (`id`) into another (`intoId`), which takes over all its purchases and keeps its name as an alias. Irreversible: confirm with the user.',
        scope: 'wallet:write',
        covers: ['products.merge'],
        inputSchema: { id: Uuid, intoId: Uuid },
        annotations: DELETES,
        handler: async (input) => this.products.merge(input.id, input.intoId),
      }),

      defineTool({
        name: 'delete_product',
        title: 'Delete a product',
        description: 'Deletes a product that no item refers to.',
        scope: 'wallet:write',
        covers: ['products.remove'],
        inputSchema: { id: Uuid },
        annotations: DELETES,
        handler: async (input) => this.products.remove(input.id),
      }),

      // ── Saved views ───────────────────────────────────────────────────────────
      defineTool({
        name: 'create_saved_view',
        title: 'Save a transaction view',
        description:
          'Saves a transaction filter for reuse in the application (`filters`: from, to, q for text, accounts, categories, sort, order). `shared: true` shares it with the household.',
        scope: 'wallet:write',
        covers: ['savedViews.create'],
        inputSchema: CreateSavedView.shape,
        annotations: CREATES,
        handler: async (input) => this.savedViews.create(input, this.userId()),
      }),

      defineTool({
        name: 'delete_saved_view',
        title: 'Delete a saved view',
        description: 'Deletes a saved view.',
        scope: 'wallet:write',
        covers: ['savedViews.remove'],
        inputSchema: { id: Uuid },
        annotations: DELETES,
        handler: async (input) => this.savedViews.remove(input.id, this.userId()),
      }),

      // ── Household administration ──────────────────────────────────────────────
      defineTool({
        name: 'update_household',
        title: 'Edit the household',
        description: 'Renames the household or changes its time zone.',
        scope: 'household:admin',
        minRole: 'ADMIN',
        covers: ['settings.updateTenant'],
        inputSchema: UpdateTenant.shape,
        annotations: OVERWRITES,
        handler: async (input) => this.settings.updateTenant(input),
      }),

      defineTool({
        name: 'add_member',
        title: 'Add a member',
        description:
          'Attaches an existing open-wallet account to the household, by email address, with a role (VIEWER, MEMBER, ADMIN, OWNER).',
        scope: 'household:admin',
        minRole: 'OWNER',
        covers: ['settings.addMember'],
        inputSchema: AddMember.shape,
        annotations: CREATES,
        handler: async (input) => this.settings.addMember(input),
      }),

      defineTool({
        name: 'set_member_role',
        title: 'Change a member’s role',
        description: 'Changes a member’s role (see list_members for their identifier).',
        scope: 'household:admin',
        minRole: 'OWNER',
        covers: ['settings.updateMemberRole'],
        inputSchema: { id: Uuid, role: MembershipRole },
        annotations: OVERWRITES,
        handler: async (input) => this.settings.updateMemberRole(input.id, input.role),
      }),

      defineTool({
        name: 'remove_member',
        title: 'Remove a member',
        description: 'Removes a member from the household. Confirm with the user.',
        scope: 'household:admin',
        minRole: 'OWNER',
        covers: ['settings.removeMember'],
        inputSchema: { id: Uuid },
        annotations: DELETES,
        handler: async (input) => this.settings.removeMember(input.id),
      }),
    ];
  }
}
