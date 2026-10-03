import { Injectable } from '@nestjs/common';
import {
  CreateMerchant,
  CreatePaymentMethod,
  CreateTag,
  UpdateMerchant,
  UpdatePaymentMethod,
  UpdateTag,
  Uuid,
} from '@open-wallet/contracts';
import { z } from 'zod';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { MerchantsService } from '../merchants/merchants.service.js';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service.js';
import { TagsService } from '../tags/tags.service.js';
import { defineTool, type McpToolDefinition } from './mcp-tool.js';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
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

/** Merchants, payment methods and tags. */
@Injectable()
export class ReferentialTools {
  constructor(
    private readonly merchants: MerchantsService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly tags: TagsService,
  ) {}

  definitions(): McpToolDefinition[] {
    return [
      // ── Merchants ─────────────────────────────────────────────────────────────
      defineTool({
        name: 'list_merchants',
        title: 'Merchants',
        description:
          'Merchants known to the household, with their aliases (statement or receipt labels), default category and number of transactions. `search` also looks in aliases.',
        scope: 'wallet:read',
        covers: ['merchants.list', 'merchants.get'],
        inputSchema: {
          search: z.string().max(200).optional(),
          limit: z.number().int().min(1).max(500).optional().describe('Default: 100.'),
        },
        annotations: READ_ONLY,
        handler: async (input) =>
          this.merchants.list({ search: input.search, limit: input.limit ?? 100 }),
      }),

      defineTool({
        name: 'create_merchant',
        title: 'Create a merchant',
        description:
          'Creates a merchant, optionally with a default category (used when recording) and aliases: the labels under which it appears ("CB CARREFOUR 4523").',
        scope: 'wallet:write',
        covers: ['merchants.create'],
        inputSchema: CreateMerchant.shape,
        annotations: CREATES,
        handler: async (input) => this.merchants.create(input),
      }),

      defineTool({
        name: 'update_merchant',
        title: 'Edit a merchant',
        description: 'Renames a merchant, changes its default category or its website.',
        scope: 'wallet:write',
        covers: ['merchants.update'],
        inputSchema: UpdateMerchant.extend({ id: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => this.merchants.update(input),
      }),

      defineTool({
        name: 'add_merchant_alias',
        title: 'Add an alias to a merchant',
        description:
          'Remembers one more label for a merchant, to recognize it next time on a statement or receipt.',
        scope: 'wallet:write',
        covers: ['merchants.addAlias'],
        inputSchema: { id: Uuid, pattern: z.string().trim().min(1).max(200) },
        annotations: REVERSIBLE,
        handler: async (input) => this.merchants.addAlias(input.id, input.pattern),
      }),

      defineTool({
        name: 'merge_merchants',
        title: 'Merge two merchants',
        description:
          'Merges a duplicate merchant (`id`) into another (`intoId`): transactions, aliases and history move to the target, which keeps the old name as an alias. Irreversible: confirm with the user.',
        scope: 'wallet:write',
        covers: ['merchants.merge'],
        inputSchema: { id: Uuid, intoId: Uuid },
        annotations: DELETES,
        handler: async (input) => this.merchants.merge(input.id, input.intoId),
      }),

      defineTool({
        name: 'delete_merchant',
        title: 'Delete a merchant',
        description:
          'Deletes a merchant that no transaction refers to; otherwise, merge it instead.',
        scope: 'wallet:write',
        covers: ['merchants.remove'],
        inputSchema: { id: Uuid },
        annotations: DELETES,
        handler: async (input) => this.merchants.remove(input.id),
      }),

      // ── Payment methods ──────────────────────────────────────────────
      defineTool({
        name: 'list_payment_methods',
        title: 'Payment methods',
        description:
          'Cards, direct debits, cash… of the household, each attached to the account it debits. `isDefault`: suggested by default on that account.',
        scope: 'wallet:read',
        covers: ['paymentMethods.list'],
        inputSchema: { includeArchived: z.boolean().optional() },
        annotations: READ_ONLY,
        handler: async (input) => this.paymentMethods.list(input.includeArchived ?? false),
      }),

      defineTool({
        name: 'create_payment_method',
        title: 'Create a payment method',
        description:
          'Adds a payment method (CARD, TRANSFER, DIRECT_DEBIT, CASH, CHECK, OTHER) to a real account. `personal: true` attaches it to the signed-in user rather than to the household.',
        scope: 'wallet:write',
        covers: ['paymentMethods.create'],
        inputSchema: CreatePaymentMethod.shape,
        annotations: CREATES,
        handler: async (input) =>
          this.paymentMethods.create(input, RequestContextStorage.requireUserId()),
      }),

      defineTool({
        name: 'update_payment_method',
        title: 'Edit a payment method',
        description:
          'Renames a payment method, changes its type or its last four digits, or makes it the default.',
        scope: 'wallet:write',
        covers: ['paymentMethods.update'],
        inputSchema: UpdatePaymentMethod.extend({ id: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => this.paymentMethods.update(input),
      }),

      defineTool({
        name: 'archive_payment_method',
        title: 'Archive a payment method',
        description: 'Archives (or unarchives) a payment method, for example an expired card.',
        scope: 'wallet:write',
        covers: ['paymentMethods.archive'],
        inputSchema: { id: Uuid, archived: z.boolean().default(true) },
        annotations: REVERSIBLE,
        handler: async (input) => this.paymentMethods.archive(input.id, input.archived),
      }),

      // ── Tags ──────────────────────────────────────────────────────────────────
      defineTool({
        name: 'list_tags',
        title: 'Tags',
        description:
          'Free-form tags of the household ("holidays", "refundable"…) and their number of transactions. To filter transactions by tag: search_transactions with `tagIds`.',
        scope: 'wallet:read',
        covers: ['tags.list'],
        inputSchema: {},
        annotations: READ_ONLY,
        handler: async () => this.tags.list(),
      }),

      defineTool({
        name: 'create_tag',
        title: 'Create a tag',
        description: 'Creates a tag, with an optional colour.',
        scope: 'wallet:write',
        covers: ['tags.create'],
        inputSchema: CreateTag.shape,
        annotations: CREATES,
        handler: async (input) => this.tags.create(input),
      }),

      defineTool({
        name: 'update_tag',
        title: 'Edit a tag',
        description: 'Renames or recolours a tag.',
        scope: 'wallet:write',
        covers: ['tags.update'],
        inputSchema: UpdateTag.extend({ id: Uuid }).shape,
        annotations: OVERWRITES,
        handler: async (input) => this.tags.update(input),
      }),

      defineTool({
        name: 'delete_tag',
        title: 'Delete a tag',
        description: 'Deletes a tag and removes it from all its transactions.',
        scope: 'wallet:write',
        covers: ['tags.remove'],
        inputSchema: { id: Uuid },
        annotations: DELETES,
        handler: async (input) => this.tags.remove(input.id),
      }),

      defineTool({
        name: 'set_transaction_tags',
        title: 'Tag a transaction',
        description:
          'Replaces a transaction’s tags with the given list (an empty list removes them all).',
        scope: 'wallet:write',
        covers: ['tags.setForTransaction'],
        inputSchema: { transactionId: Uuid, tagIds: z.array(Uuid).max(20) },
        annotations: OVERWRITES,
        handler: async (input) => this.tags.setForTransaction(input.transactionId, input.tagIds),
      }),
    ];
  }
}
