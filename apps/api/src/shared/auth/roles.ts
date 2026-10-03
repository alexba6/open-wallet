import { SetMetadata } from '@nestjs/common';
import type { MembershipRole } from '@open-wallet/contracts';

export const ROLE_KEY = 'ow:required-role';

/**
 * `ANY`: the route touches no household data — changing one's password, creating,
 * switching or leaving a household. A read-only member must be able to do it, and
 * requiring `MEMBER` would lock them in the household they were put in.
 */
export type RoleRequirement = MembershipRole | 'ANY';

/** Minimum role required by a route, when the default rule is not enough. */
export const RequireRole = (role: RoleRequirement) => SetMetadata(ROLE_KEY, role);

/** Route open to any household member, read-only included. */
export const AnyRole = () => RequireRole('ANY');

/**
 * Roles are nested: an owner can do everything a member can. A rank rather than a
 * permission matrix — four roles do not justify more, and the matrix would have drifted
 * from the routes.
 */
export const ROLE_RANK: Record<MembershipRole, number> = {
  VIEWER: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

/** Methods that modify nothing: accessible down to the `VIEWER` role. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Default requirement of a route, inferred from its HTTP method.
 *
 * Annotating each mutation by hand would end in an omission, and the omission would
 * open writes to the "read-only" role — exactly what must be made impossible. The
 * contract has no route that writes on GET; that is a property we hold, not a bet.
 */
export function defaultRequirement(method: string): RoleRequirement {
  return READ_METHODS.has(method) ? 'VIEWER' : 'MEMBER';
}

export function satisfies(role: MembershipRole, required: RoleRequirement): boolean {
  return required === 'ANY' || ROLE_RANK[role] >= ROLE_RANK[required];
}

export const ROLE_LABEL: Record<MembershipRole, string> = {
  OWNER: 'owner',
  ADMIN: 'administrator',
  MEMBER: 'member',
  VIEWER: 'read-only',
};
