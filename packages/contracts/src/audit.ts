import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Uuid } from './primitives';

export const AuditAction = z.enum([
  'CREATE',
  'UPDATE',
  'DELETE',
  'RESTORE',
  'VALIDATE',
  'REJECT',
  'LOGIN',
]);
export type AuditAction = z.infer<typeof AuditAction>;

/** An RFC 6902 operation — `replace` only, see `packages/db/src/audit.ts`. */
export const AuditPatchOperation = z.object({
  op: z.literal('replace'),
  path: z.string(),
  from: z.unknown(),
  value: z.unknown(),
});

export const AuditLogEntry = z.object({
  id: Uuid,
  action: AuditAction,
  entityType: z.string(),
  entityId: z.string(),
  actorEmail: z.string().nullable(),
  /** Channel of the action when it is not the application: `mcp · Claude`. */
  via: z.string().nullable(),
  patch: z.array(AuditPatchOperation).nullable(),
  createdAt: z.iso.datetime(),
});

export type AuditLogEntry = z.infer<typeof AuditLogEntry>;

export const AuditLogPage = z.object({
  items: z.array(AuditLogEntry),
  nextCursor: z.string().nullable(),
});

export type AuditLogPage = z.infer<typeof AuditLogPage>;

export const auditContract = {
  list: oc
    .route({ method: 'GET', path: '/audit', summary: 'Household audit log', tags: ['audit'] })
    .input(
      z.object({
        entityType: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
    )
    .output(AuditLogPage),
};
