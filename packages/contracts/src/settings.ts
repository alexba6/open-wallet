import { oc } from '@orpc/contract';
import { z } from 'zod';
import { MembershipRole } from './auth';
import { HouseholdName } from './households';
import { Uuid } from './primitives';

export const TenantInfo = z.object({
  id: Uuid,
  name: z.string(),
  slug: z.string(),
  timezone: z.string(),
  currency: z.string().length(3),
});

export const Member = z.object({
  id: Uuid,
  userId: Uuid,
  email: z.email(),
  displayName: z.string().nullable(),
  role: MembershipRole,
  joinedAt: z.iso.datetime(),
});

export type TenantInfo = z.infer<typeof TenantInfo>;
export type Member = z.infer<typeof Member>;

/**
 * Neither the currency nor the identifier can be changed: the whole ledger already
 * written assumes them. The name and the time zone rewrite nothing.
 */
export const UpdateTenant = z.object({
  name: HouseholdName.optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
});

/**
 * An *existing* account is attached, not created: setting a password on someone's
 * behalf, or making them exist at the OIDC provider, has no place on this screen. OIDC
 * groups and `user:set --tenant` therefore remain the two entry doors of a new account;
 * this one is the household's, once the account is there.
 */
export const AddMember = z.object({
  email: z.email().max(254).toLowerCase().trim(),
  role: MembershipRole.default('MEMBER'),
});

export type UpdateTenant = z.infer<typeof UpdateTenant>;
export type AddMember = z.infer<typeof AddMember>;

const NotFound = {
  NOT_FOUND: { status: 404, message: 'Not found' },
} as const;

const Conflict = {
  CONFLICT: { status: 409, message: 'Operation impossible as it stands' },
} as const;

const Forbidden = {
  FORBIDDEN: { status: 403, message: 'Insufficient role' },
} as const;

/**
 * The active household: its identity and its members.
 *
 * Member management is reserved for the owner — the guard checks it, not only the
 * interface. Creating or switching households belongs to `households`, the collection.
 */
export const settingsContract = {
  tenant: oc
    .route({ method: 'GET', path: '/settings/tenant', tags: ['settings'] })
    .output(TenantInfo),

  updateTenant: oc
    .route({
      method: 'PATCH',
      path: '/settings/tenant',
      summary: 'Renames the household or changes its time zone',
      tags: ['settings'],
    })
    .input(UpdateTenant)
    .errors(Forbidden)
    .output(TenantInfo),

  members: oc
    .route({ method: 'GET', path: '/settings/members', tags: ['settings'] })
    .output(z.array(Member)),

  addMember: oc
    .route({
      method: 'POST',
      path: '/settings/members',
      summary: 'Attaches an existing account to the household',
      successStatus: 201,
      tags: ['settings'],
    })
    .input(AddMember)
    .errors({ ...NotFound, ...Conflict, ...Forbidden })
    .output(Member),

  updateMemberRole: oc
    .route({ method: 'PATCH', path: '/settings/members/{id}', tags: ['settings'] })
    .input(z.object({ id: Uuid, role: MembershipRole }))
    .errors({ ...NotFound, ...Conflict, ...Forbidden })
    .output(Member),

  removeMember: oc
    .route({ method: 'DELETE', path: '/settings/members/{id}', tags: ['settings'] })
    .input(z.object({ id: Uuid }))
    .errors({ ...NotFound, ...Conflict, ...Forbidden })
    .output(z.object({ id: Uuid })),
};
