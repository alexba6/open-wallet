import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { parseServerEnv } from '@open-wallet/config';
import type { OAuthScope } from '@open-wallet/contracts';
import { seedChartOfAccounts } from '@open-wallet/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { OAuthTokensService } from '../src/modules/oauth/oauth-tokens.service.js';
import { SERVER_ENV } from '../src/shared/config/env.module.js';
import { applyGlobalPrefix } from '../src/shared/http/global-prefix.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

/**
 * MCP server, with the SDK's real client against the API listening on a port.
 *
 * Tokens are issued directly by the service: the flow that produces them is covered by
 * oauth.spec.ts.
 */

const INTERNAL = 'http://localhost:3000';
const RESOURCE = `${INTERNAL}/api/mcp`;

interface TextResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}

function parsed(result: unknown): unknown {
  const { content } = result as TextResult;
  return JSON.parse(content[0]?.text ?? 'null');
}

describe('MCP server', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: OAuthTokensService;
  let endpoint: URL;

  const suffix = randomUUID().slice(0, 8);
  const userId = randomUUID();
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const clientRef = randomUUID();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SERVER_ENV)
      .useFactory({ factory: () => ({ ...parseServerEnv(), APP_URL: INTERNAL }) })
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    applyGlobalPrefix(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    endpoint = new URL(`http://127.0.0.1:${port}/api/mcp`);

    prisma = app.get(PrismaService);
    tokens = app.get(OAuthTokensService);

    await prisma.system.tenant.createMany({
      data: [
        { id: tenantId, name: 'MCP household', slug: `mcp-${suffix}` },
        { id: otherTenantId, name: 'Neighbouring household', slug: `mcp-neighbour-${suffix}` },
      ],
    });
    await prisma.system.user.create({
      // An account must carry a sign-in method (users_has_credential constraint).
      data: { id: userId, email: `mcp-${suffix}@open-wallet.local`, oidcSub: `mcp-test-${suffix}` },
    });
    await prisma.system.membership.create({ data: { tenantId, userId, role: 'OWNER' } });
    await prisma.system.account.createMany({
      data: [
        { tenantId, kind: 'ASSET', name: 'Checking account', slug: 'checking', path: 'checking' },
        {
          tenantId: otherTenantId,
          kind: 'ASSET',
          name: 'Neighbour’s account',
          slug: 'neighbour',
          path: 'neighbour',
        },
      ],
    });
    await seedChartOfAccounts(prisma.system, tenantId);
    await prisma.system.oAuthClient.create({
      data: {
        id: clientRef,
        clientId: `owc_test_${suffix}`,
        kind: 'DCR',
        name: 'Test MCP client',
        redirectUris: ['http://localhost/callback'],
      },
    });
  }, 30_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.system.user.deleteMany({ where: { id: userId } });
      await prisma.system.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
      await prisma.system.oAuthClient.deleteMany({ where: { id: clientRef } });
    }
    await app?.close();
  });

  async function accessToken(scopes: OAuthScope[], resource = RESOURCE): Promise<string> {
    const { tokens: issued } = await tokens.createGrant({
      clientRef,
      userId,
      tenantId,
      scopes,
      offlineAccess: false,
      resource,
    });
    return issued.access_token;
  }

  async function connect(token: string): Promise<Client> {
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    return client;
  }

  const initialize = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'curl', version: '0' },
    },
  };

  async function rawPost(headers: Record<string, string> = {}) {
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(initialize),
    });
  }

  describe('authentication', () => {
    it('answers 401 with the pointer to the resource metadata', async () => {
      const response = await rawPost();
      expect(response.status).toBe(401);
      const challenge = response.headers.get('www-authenticate') ?? '';
      expect(challenge).toContain(
        `resource_metadata="${INTERNAL}/.well-known/oauth-protected-resource/api/mcp"`,
      );
      expect(challenge).not.toContain('invalid_token');
    });

    it('reports an invalid token', async () => {
      const response = await rawPost({ authorization: 'Bearer owa_made-up' });
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toContain('error="invalid_token"');
    });

    it('refuses a token issued for another resource', async () => {
      const token = await accessToken(['wallet:read'], 'https://elsewhere.example.test/api/mcp');
      const response = await rawPost({ authorization: `Bearer ${token}` });
      expect(response.status).toBe(401);
    });

    it('answers 405 outside POST', async () => {
      const response = await fetch(endpoint, { method: 'GET' });
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    });
  });

  describe('writing', () => {
    async function ids(client: Client) {
      const accounts = parsed(await client.callTool({ name: 'list_accounts', arguments: {} })) as {
        id: string;
        name: string;
      }[];
      const categories = parsed(
        await client.callTool({ name: 'get_category_tree', arguments: {} }),
      ) as { id: string; kind: string; parentId: string | null }[];
      const checking = accounts.find((account) => account.name === 'Checking account')
        ?.id as string;
      const expense = categories.find((c) => c.kind === 'EXPENSE' && c.parentId !== null)
        ?.id as string;
      return { checking, expense };
    }

    it('only announces write tools with the wallet:write scope', async () => {
      const reader = await connect(await accessToken(['wallet:read']));
      const writer = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const readNames = (await reader.listTools()).tools.map((tool) => tool.name);
        expect(readNames).not.toContain('create_transaction');
        const { tools } = await writer.listTools();
        const remove = tools.find((tool) => tool.name === 'delete_transaction');
        expect(remove?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
        expect(tools.map((tool) => tool.name)).not.toContain('add_member');
      } finally {
        await reader.close();
        await writer.close();
      }
    });

    it('records an expense, traces it in the audit log, then deletes it', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const { checking, expense } = await ids(client);
        const created = parsed(
          await client.callTool({
            name: 'create_transaction',
            arguments: {
              kind: 'EXPENSE',
              accountId: checking,
              bookedAt: '2026-09-15',
              description: 'Carrefour groceries',
              lines: [{ categoryId: expense, amountCents: 4590 }],
            },
          }),
        ) as { id: string; amount: string; entries: { amountCents: number }[] };
        expect(created.amount).toMatch(/45\.90/);
        expect(created.entries.reduce((sum, entry) => sum + entry.amountCents, 0)).toBe(0);

        const log = await prisma.system.auditLog.findFirst({
          where: { entityId: created.id, action: 'CREATE' },
        });
        expect(log).toMatchObject({ actorUserId: userId, userAgent: 'mcp · Test MCP client' });

        const accounts = parsed(
          await client.callTool({ name: 'list_accounts', arguments: {} }),
        ) as { name: string; balanceCents: number }[];
        expect(accounts.find((a) => a.name === 'Checking account')?.balanceCents).toBe(-4590);

        const removed = (await client.callTool({
          name: 'delete_transaction',
          arguments: { id: created.id },
        })) as TextResult;
        expect(removed.isError).toBeFalsy();
      } finally {
        await client.close();
      }
    });

    it('creates an account then transfers money to it, without the transfer counting as an expense', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const { checking } = await ids(client);
        const savings = parsed(
          await client.callTool({
            name: 'create_account',
            arguments: { kind: 'ASSET', subtype: 'SAVINGS', name: 'Savings account' },
          }),
        ) as { id: string };
        const transfer = parsed(
          await client.callTool({
            name: 'create_transfer',
            arguments: {
              fromAccountId: checking,
              toAccountId: savings.id,
              amountCents: 50000,
              bookedAt: '2026-09-16',
            },
          }),
        ) as { kind: string };
        expect(transfer.kind).toBe('TRANSFER');

        const spending = parsed(
          await client.callTool({
            name: 'search_transactions',
            arguments: { kinds: ['EXPENSE'], from: '2026-09-16', to: '2026-09-16' },
          }),
        ) as { totalCount: number };
        expect(spending.totalCount).toBe(0);
      } finally {
        await client.close();
      }
    });

    it('refuses to write to an account of another household', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const { expense } = await ids(client);
        const neighbour = await prisma.system.account.findFirstOrThrow({
          where: { tenantId: otherTenantId },
        });
        const result = (await client.callTool({
          name: 'create_transaction',
          arguments: {
            kind: 'EXPENSE',
            accountId: neighbour.id,
            bookedAt: '2026-09-15',
            description: 'Attempt',
            lines: [{ categoryId: expense, amountCents: 100 }],
          },
        })) as TextResult;
        expect(result.isError).toBe(true);
        expect(await prisma.system.transaction.count({ where: { tenantId: otherTenantId } })).toBe(
          0,
        );
      } finally {
        await client.close();
      }
    });

    it('applies the role required by the administration routes', async () => {
      await prisma.system.membership.update({
        where: { tenantId_userId: { tenantId, userId } },
        data: { role: 'ADMIN' },
      });
      const client = await connect(await accessToken(['wallet:read', 'household:admin']));
      try {
        const names = (await client.listTools()).tools.map((tool) => tool.name);
        expect(names).toContain('update_household');
        expect(names).not.toContain('add_member');
        expect(names).not.toContain('remove_member');
      } finally {
        await client.close();
        await prisma.system.membership.update({
          where: { tenantId_userId: { tenantId, userId } },
          data: { role: 'OWNER' },
        });
      }
    });
  });

  describe('composite tools and prompts', () => {
    it('find locates an account regardless of accents and case', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const results = parsed(
          await client.callTool({ name: 'find', arguments: { query: 'CHÉCKING' } }),
        ) as { type: string; label: string }[];
        expect(results[0]).toMatchObject({ type: 'account', label: 'Checking account' });
      } finally {
        await client.close();
      }
    });

    it('record_purchase records the expense and its items, then bulk_create spots the duplicate', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const accounts = parsed(
          await client.callTool({
            name: 'find',
            arguments: { query: 'checking', types: ['account'] },
          }),
        ) as { id: string }[];
        const categories = parsed(
          await client.callTool({ name: 'get_category_tree', arguments: {} }),
        ) as { id: string; kind: string; parentId: string | null }[];
        const checking = accounts[0]?.id as string;
        const expense = categories.find((c) => c.kind === 'EXPENSE' && c.parentId !== null)
          ?.id as string;

        const purchase = parsed(
          await client.callTool({
            name: 'record_purchase',
            arguments: {
              accountId: checking,
              categoryId: expense,
              bookedAt: '2026-08-10',
              description: 'Saturday market',
              items: [
                { productLabel: 'Tomatoes', quantity: 1.5, unitPriceCents: 400 },
                { productLabel: 'Bread', unitPriceCents: 130, discountCents: 10 },
              ],
            },
          }),
        ) as { transaction: { id: string; amountCents: number }; items: number };
        expect(purchase.transaction.amountCents).toBe(720);
        expect(purchase.items).toBe(2);

        const detail = parsed(
          await client.callTool({
            name: 'get_transaction',
            arguments: { id: purchase.transaction.id },
          }),
        ) as { receiptItems: unknown[] };
        expect(detail.receiptItems).toHaveLength(2);

        const line = { categoryId: expense, amountCents: 720 };
        const batch = {
          transactions: [
            {
              kind: 'EXPENSE',
              accountId: checking,
              bookedAt: '2026-08-11',
              description: 'MARKET',
              lines: [line],
            },
            {
              kind: 'EXPENSE',
              accountId: checking,
              bookedAt: '2026-08-20',
              description: 'Bakery',
              lines: [{ categoryId: expense, amountCents: 250 }],
            },
          ],
        };
        const preview = parsed(
          await client.callTool({ name: 'bulk_create_transactions', arguments: batch }),
        ) as { summary: Record<string, number> };
        expect(preview.summary).toMatchObject({ ready: 1, duplicates: 1, created: 0 });

        const applied = parsed(
          await client.callTool({
            name: 'bulk_create_transactions',
            arguments: { ...batch, dryRun: false },
          }),
        ) as { summary: Record<string, number>; items: { status: string; id?: string }[] };
        expect(applied.summary).toMatchObject({ created: 1, duplicates: 1 });

        const created = applied.items.find((item) => item.status === 'created')?.id as string;
        const recat = parsed(
          await client.callTool({
            name: 'bulk_recategorize',
            arguments: {
              transactionIds: [created],
              categoryId: categories.find((c) => c.kind === 'EXPENSE' && c.id !== expense)?.id,
            },
          }),
        ) as { items: { status: string }[] };
        expect(recat.items[0]?.status).toBe('would_change');
      } finally {
        await client.close();
      }
    });

    it('compare_periods and check_budget_impact answer', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const comparison = parsed(
          await client.callTool({
            name: 'compare_periods',
            arguments: {
              current: { from: '2026-08-01', to: '2026-08-31' },
              previous: { from: '2026-07-01', to: '2026-07-31' },
            },
          }),
        ) as { categories: { currentCents: number }[] };
        expect(comparison.categories.some((c) => c.currentCents > 0)).toBe(true);

        const categories = parsed(
          await client.callTool({ name: 'get_category_tree', arguments: {} }),
        ) as { id: string; kind: string }[];
        const impact = parsed(
          await client.callTool({
            name: 'check_budget_impact',
            arguments: {
              categoryId: categories.find((c) => c.kind === 'EXPENSE')?.id,
              amountCents: 1000,
            },
          }),
        ) as { impacts: unknown[] };
        expect(impact.impacts).toEqual([]);
      } finally {
        await client.close();
      }
    });

    it('offers prompts according to the rights', async () => {
      const reader = await connect(await accessToken(['wallet:read']));
      const writer = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const readOnly = (await reader.listPrompts()).prompts.map((prompt) => prompt.name);
        expect(readOnly).toEqual(['monthly-review']);
        const all = (await writer.listPrompts()).prompts.map((prompt) => prompt.name);
        expect(all).toEqual(
          expect.arrayContaining([
            'monthly-review',
            'log-receipt',
            'categorize-drafts',
            'reconcile',
          ]),
        );
        const review = await reader.getPrompt({
          name: 'monthly-review',
          arguments: { month: '2026-03' },
        });
        const [first] = review.messages;
        const text = first ? (first.content as { text: string }).text : '';
        expect(text).toContain('2026-03-31');
        expect(text).toContain('2026-02-01');
      } finally {
        await reader.close();
        await writer.close();
      }
    });
  });

  describe('merchants, payment methods, tags', () => {
    it('creates a merchant with an alias, finds it with find, then merges a duplicate', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const carrefour = parsed(
          await client.callTool({
            name: 'create_merchant',
            arguments: { name: 'Carrefour Market', aliases: ['CB CARREFOUR 4523'] },
          }),
        ) as { id: string; aliases: string[] };
        expect(carrefour.aliases).toEqual(['cb carrefour 4523']);

        const duplicate = (await client.callTool({
          name: 'create_merchant',
          arguments: { name: 'carrefour  MARKET' },
        })) as TextResult;
        expect(duplicate.isError).toBe(true);

        const found = parsed(
          await client.callTool({
            name: 'find',
            arguments: { query: 'cb carrefour', types: ['merchant'] },
          }),
        ) as { id: string }[];
        expect(found[0]?.id).toBe(carrefour.id);

        const twin = parsed(
          await client.callTool({ name: 'create_merchant', arguments: { name: 'Carrefour Mkt' } }),
        ) as { id: string };
        const merged = parsed(
          await client.callTool({
            name: 'merge_merchants',
            arguments: { id: twin.id, intoId: carrefour.id },
          }),
        ) as { aliases: string[] };
        expect(merged.aliases).toContain('carrefour mkt');
        expect(await prisma.system.merchant.count({ where: { id: twin.id } })).toBe(0);
      } finally {
        await client.close();
      }
    });

    it('keeps only one default payment method per account', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const [account] = parsed(
          await client.callTool({
            name: 'find',
            arguments: { query: 'checking', types: ['account'] },
          }),
        ) as { id: string }[];
        const card = parsed(
          await client.callTool({
            name: 'create_payment_method',
            arguments: {
              accountId: account?.id,
              type: 'CARD',
              label: 'Visa',
              last4: '4242',
              isDefault: true,
            },
          }),
        ) as { id: string; isDefault: boolean };
        expect(card.isDefault).toBe(true);
        await client.callTool({
          name: 'create_payment_method',
          arguments: { accountId: account?.id, type: 'CARD', label: 'Mastercard', isDefault: true },
        });
        const methods = parsed(
          await client.callTool({ name: 'list_payment_methods', arguments: {} }),
        ) as { label: string; isDefault: boolean }[];
        expect(methods.filter((m) => m.isDefault).map((m) => m.label)).toEqual(['Mastercard']);

        const categories = parsed(
          await client.callTool({ name: 'get_category_tree', arguments: {} }),
        ) as { id: string }[];
        const onCategory = (await client.callTool({
          name: 'create_payment_method',
          arguments: { accountId: categories[0]?.id, type: 'CASH', label: 'Wrong account' },
        })) as TextResult;
        expect(onCategory.isError).toBe(true);
      } finally {
        await client.close();
      }
    });

    it('tags a transaction and finds it by tag, without being able to link another household', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const tag = parsed(
          await client.callTool({
            name: 'create_tag',
            arguments: { name: 'holidays', color: 'sky' },
          }),
        ) as { id: string };
        const page = parsed(
          await client.callTool({
            name: 'search_transactions',
            arguments: { kinds: ['EXPENSE'], limit: 1 },
          }),
        ) as { items: { id: string }[] };
        const transactionId = page.items[0]?.id as string;
        expect(transactionId).toBeDefined();

        await client.callTool({
          name: 'set_transaction_tags',
          arguments: { transactionId, tagIds: [tag.id] },
        });
        const tagged = parsed(
          await client.callTool({ name: 'search_transactions', arguments: { tagIds: [tag.id] } }),
        ) as { items: { id: string }[] };
        expect(tagged.items.map((t) => t.id)).toEqual([transactionId]);

        const detail = parsed(
          await client.callTool({ name: 'get_transaction', arguments: { id: transactionId } }),
        ) as { tags: { name: string }[] };
        expect(detail.tags.map((t) => t.name)).toEqual(['holidays']);

        const foreignTag = await prisma.system.tag.create({
          data: { tenantId: otherTenantId, name: `neighbour-${suffix}` },
        });
        const crossTenant = (await client.callTool({
          name: 'set_transaction_tags',
          arguments: { transactionId, tagIds: [foreignTag.id] },
        })) as TextResult;
        expect(crossTenant.isError).toBe(true);
        expect(
          await prisma.system.tagOnTransaction.count({ where: { tagId: foreignTag.id } }),
        ).toBe(0);
      } finally {
        await client.close();
      }
    });
  });

  describe('resources', () => {
    it('exposes the chart of accounts, the conventions and the templates', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const { resources } = await client.listResources();
        expect(resources.map((resource) => resource.uri)).toEqual(
          expect.arrayContaining([
            'openwallet://conventions',
            'openwallet://household',
            'openwallet://chart-of-accounts',
            'openwallet://budgets/current',
          ]),
        );
        const { resourceTemplates } = await client.listResourceTemplates();
        expect(resourceTemplates.map((template) => template.uriTemplate)).toEqual(
          expect.arrayContaining(['openwallet://accounts/{id}', 'openwallet://transactions/{id}']),
        );

        const conventions = await client.readResource({ uri: 'openwallet://conventions' });
        expect((conventions.contents[0] as { text: string }).text).toContain('Double entry');

        const chart = await client.readResource({ uri: 'openwallet://chart-of-accounts' });
        const plan = JSON.parse((chart.contents[0] as { text: string }).text) as {
          accounts: { id: string; name: string }[];
          categories: unknown[];
        };
        const checking = plan.accounts.find((account) => account.name === 'Checking account');
        expect(checking).toBeDefined();
        expect(plan.categories.length).toBeGreaterThan(10);

        const account = await client.readResource({
          uri: `openwallet://accounts/${checking?.id}`,
        });
        expect(JSON.parse((account.contents[0] as { text: string }).text)).toMatchObject({
          name: 'Checking account',
        });
      } finally {
        await client.close();
      }
    });
  });

  describe('tools', () => {
    it('announces read tools, marked as such', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const { tools } = await client.listTools();
        const names = tools.map((tool) => tool.name);
        expect(names).toEqual(
          expect.arrayContaining([
            'whoami',
            'list_accounts',
            'get_category_tree',
            'search_transactions',
            'get_transaction',
            'get_cash_flow',
            'list_budgets',
            'get_price_history',
            'get_audit_log',
          ]),
        );
        expect(names.length).toBeGreaterThanOrEqual(20);
        for (const tool of tools) {
          expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
        }
      } finally {
        await client.close();
      }
    });

    it('get_category_tree gives every category a readable path', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const categories = parsed(
          await client.callTool({ name: 'get_category_tree', arguments: {} }),
        ) as { label: string; kind: string; parentId: string | null }[];
        expect(categories.length).toBeGreaterThan(10);
        const nested = categories.find((category) => category.parentId !== null);
        expect(nested?.label).toContain(' › ');
        expect(new Set(categories.map((category) => category.kind))).toEqual(
          new Set(['EXPENSE', 'INCOME']),
        );
      } finally {
        await client.close();
      }
    });

    it('returns a readable error for an object that does not exist', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const result = (await client.callTool({
          name: 'get_transaction',
          arguments: { id: randomUUID() },
        })) as TextResult;
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toMatch(/not found/i);
      } finally {
        await client.close();
      }
    });

    it('get_monthly_spending, list_members and get_audit_log answer', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const months = parsed(
          await client.callTool({ name: 'get_monthly_spending', arguments: { months: 3 } }),
        ) as unknown[];
        expect(months).toHaveLength(3);
        const members = parsed(await client.callTool({ name: 'list_members', arguments: {} })) as {
          role: string;
        }[];
        expect(members.map((member) => member.role)).toContain('OWNER');
        const audit = (await client.callTool({
          name: 'get_audit_log',
          arguments: { limit: 5 },
        })) as TextResult;
        expect(audit.isError).toBeFalsy();
      } finally {
        await client.close();
      }
    });

    it('shows nothing beyond what the token allows', async () => {
      const client = await connect(await accessToken(['household:admin']));
      try {
        // Only administration is granted: no read or write tool.
        const names = (await client.listTools()).tools.map((tool) => tool.name);
        expect(names).not.toContain('whoami');
        expect(names).not.toContain('create_transaction');
      } finally {
        await client.close();
      }
    });

    it('whoami describes the household of the token', async () => {
      const client = await connect(await accessToken(['wallet:read', 'wallet:write']));
      try {
        const result = parsed(await client.callTool({ name: 'whoami', arguments: {} }));
        expect(result).toMatchObject({
          household: { name: 'MCP household', currency: 'EUR' },
          role: 'OWNER',
          scopes: ['wallet:read', 'wallet:write'],
        });
      } finally {
        await client.close();
      }
    });

    it('list_accounts stays within the household of the token', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const accounts = parsed(
          await client.callTool({ name: 'list_accounts', arguments: {} }),
        ) as { name: string; balanceCents: number; balance: string }[];
        const names = accounts.map((account) => account.name);
        expect(names).toContain('Checking account');
        expect(names).not.toContain('Neighbour’s account');
        const checking = accounts.find((account) => account.name === 'Checking account');
        // The balance depends on the write tests above: only its shape matters here.
        expect(Number.isInteger(checking?.balanceCents)).toBe(true);
        expect(checking?.balance).toMatch(/€/);
      } finally {
        await client.close();
      }
    });

    it('search_transactions applies the filters of the contract', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const page = parsed(
          await client.callTool({
            name: 'search_transactions',
            // A period without data: the write tests created some in 2026.
            arguments: { from: '2030-01-01', kinds: ['EXPENSE'], limit: 5 },
          }),
        ) as { totalCount: number; items: unknown[]; nextCursor: string | null };
        expect(page).toMatchObject({ totalCount: 0, items: [], nextCursor: null });
      } finally {
        await client.close();
      }
    });

    it('refuses an invalid input without passing it to the service', async () => {
      const client = await connect(await accessToken(['wallet:read']));
      try {
        const result = (await client.callTool({
          name: 'search_transactions',
          arguments: { from: '01/01/2026' },
        })) as TextResult;
        expect(result.isError).toBe(true);
      } finally {
        await client.close();
      }
    });
  });
});
