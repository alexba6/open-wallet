import type { Prisma, PrismaClient } from './generated/prisma/client.js';

export interface AuditContext {
  tenantId?: string;
  userId?: string;
  requestId?: string;
  /**
   * Channel through which the action arrived when it is not the application itself:
   * `mcp · Claude` for a connected assistant. Written to the `userAgent` column, which
   * had no other use.
   */
  via?: string;
}

/** RFC 6902 operation. Only `replace` is produced here: the log compares two states. */
export interface PatchOperation {
  op: 'replace';
  path: string;
  from: unknown;
  value: unknown;
}

/**
 * Logged models.
 *
 * An explicit list rather than "everything": logging balance snapshots or price
 * observations would drown the changes that matter under the noise of background jobs.
 */
const DEFAULT_AUDITED: ReadonlySet<string> = new Set([
  'Account',
  // Who enters the household, who leaves, who changes role: the log is the only place
  // where this can be read back afterwards.
  'Membership',
  'Tenant',
  'Transaction',
  'Budget',
  'BudgetLine',
  'RecurringRule',
  'Merchant',
  'PaymentMethod',
  'Product',
  'SavedView',
]);

/** Fields whose change teaches nobody anything. */
const NOISE = new Set(['updatedAt', 'createdAt', 'updatedById', 'createdById']);

type Args = Record<string, unknown>;
type Row = Record<string, unknown>;

/**
 * Diff between two states, in RFC 6902 format restricted to `replace`.
 *
 * Model keys are camelCase identifiers: no `~` or `/` escaping is needed, which avoids
 * shipping a whole library for three lines.
 */
export function diffRows(before: Row, after: Row): PatchOperation[] {
  const operations: PatchOperation[] = [];

  for (const [key, value] of Object.entries(after)) {
    if (NOISE.has(key)) {
      continue;
    }

    const previous = before[key];
    if (serialise(previous) !== serialise(value)) {
      operations.push({
        op: 'replace',
        path: `/${key}`,
        from: normalise(previous),
        value: normalise(value),
      });
    }
  }

  return operations;
}

function serialise(value: unknown): string {
  return JSON.stringify(normalise(value));
}

/** BigInt and Date do not survive `JSON.stringify`: they are made readable. */
function normalise(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value ?? null;
}

const CREATE_OPS = new Set(['create', 'createManyAndReturn']);
const MUTATION_OPS = new Set(['update', 'delete', 'upsert']);

/**
 * Audit log, placed in the client rather than in an HTTP interceptor.
 *
 * Intended consequence: no write path can forget it — neither a hastily added route,
 * nor a background job, nor a maintenance command. An interceptor would only see what
 * goes through HTTP.
 *
 * Failing to write to the log never cancels the business operation: losing an audit row
 * is regrettable, refusing an expense because the log is unavailable is no less so.
 */
export function withAudit<T extends { $extends: (args: never) => unknown }>(
  client: T,
  options: {
    /** Unscoped client, to read the previous state and write the log. */
    base: PrismaClient;
    resolve: () => AuditContext | undefined;
    models?: ReadonlySet<string>;
    onError?: (error: unknown) => void;
  },
): T {
  const audited = options.models ?? DEFAULT_AUDITED;

  const extension = {
    name: 'audit-log',
    query: {
      $allModels: {
        async $allOperations({
          model,
          operation,
          args,
          query,
        }: {
          model: string;
          operation: string;
          args: unknown;
          query: (args: unknown) => Promise<unknown>;
        }) {
          const context = options.resolve();

          if (!audited.has(model) || !context?.tenantId) {
            return query(args);
          }

          const isCreate = CREATE_OPS.has(operation);
          const isMutation = MUTATION_OPS.has(operation);

          if (!isCreate && !isMutation) {
            return query(args);
          }

          const where = (args as Args).where as Args | undefined;
          const before =
            isMutation && where ? ((await readOne(options.base, model, where)) ?? null) : null;

          const result = await query(args);

          try {
            await record(options.base, model, operation, context, before, result);
          } catch (error) {
            options.onError?.(error);
          }

          return result;
        },
      },
    },
  };

  return (client.$extends as (args: unknown) => T)(extension);
}

type Delegate = { findFirst: (args: unknown) => Promise<Row | null> };

/** Access to a model's delegate from its name: `Account` → `client.account`. */
function delegate(client: PrismaClient, model: string): Delegate {
  const key = model.charAt(0).toLowerCase() + model.slice(1);
  return (client as unknown as Record<string, Delegate>)[key] as Delegate;
}

async function readOne(client: PrismaClient, model: string, where: Args): Promise<Row | null> {
  return delegate(client, model).findFirst({ where });
}

async function record(
  base: PrismaClient,
  model: string,
  operation: string,
  context: AuditContext,
  before: Row | null,
  result: unknown,
): Promise<void> {
  const after = (result ?? {}) as Row;
  const entityId = String(after.id ?? before?.id ?? '');

  if (!entityId) {
    return;
  }

  const action =
    operation === 'delete'
      ? 'DELETE'
      : before === null
        ? 'CREATE'
        : after.deletedAt && !before.deletedAt
          ? 'DELETE'
          : 'UPDATE';

  const patch = before ? diffRows(before, after) : null;

  // An update that changes nothing has nothing to tell.
  if (patch && patch.length === 0) {
    return;
  }

  await base.auditLog.create({
    data: {
      tenantId: context.tenantId as string,
      actorUserId: context.userId ?? null,
      requestId: context.requestId ?? null,
      userAgent: context.via ?? null,
      action,
      entityType: model,
      entityId,
      // Prisma types `Json` as an object; an RFC 6902 array is one.
      patch: (patch ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}
