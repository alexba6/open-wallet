import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Uuid } from './primitives';

export const MembershipRole = z.enum(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']);
export type MembershipRole = z.infer<typeof MembershipRole>;

/** How the current session was opened. */
export const AuthMethod = z.enum(['PASSWORD', 'OIDC']);
export type AuthMethod = z.infer<typeof AuthMethod>;

export const TenantMembership = z.object({
  id: Uuid,
  name: z.string(),
  slug: z.string(),
  role: MembershipRole,
});

export const SessionUser = z.object({
  id: Uuid,
  email: z.email(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  locale: z.string(),
  /** Households the user belongs to. Always at least one. */
  tenants: z.array(TenantMembership).min(1),
  /** Active household for this session — carries the scoping of every request. */
  activeTenantId: Uuid,
  /** Method that opened *this* session, not the available methods. */
  authMethod: AuthMethod,
  /** A password is set — the security screen uses it to say "set" or "change". */
  hasPassword: z.boolean(),
  /** The account is attached to an OIDC identity. */
  hasOidc: z.boolean(),
});

export type SessionUser = z.infer<typeof SessionUser>;
export type TenantMembership = z.infer<typeof TenantMembership>;

/**
 * Sign-in methods actually available on this deployment.
 *
 * The sign-in screen relies on it rather than guessing: showing an SSO button when no
 * provider is configured only leads to an error page.
 */
export const AuthProviders = z.object({
  password: z.boolean(),
  oidc: z.boolean(),
  /** Label of the SSO button — the provider is not necessarily Authentik. */
  oidcLabel: z.string(),
});

export type AuthProviders = z.infer<typeof AuthProviders>;

/**
 * Password policy.
 *
 * Length first: it is the only criterion with a clear effect on resistance to cracking.
 * No composition rule (an uppercase letter, a digit, a symbol) — it mostly produces
 * "Password1!" and sticky notes, and OWASP now advises against it.
 *
 * The cap at 128 is not a security limit but a cost bound: argon2id hashes the input as
 * is, so better not let a megabyte reach it.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const Password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH, `At most ${PASSWORD_MAX_LENGTH} characters.`);

export const Credentials = z.object({
  email: z.email().max(254).toLowerCase().trim(),
  // Deliberately `z.string()` and not `Password`: tightening the policy must not turn
  // old passwords into a 422 validation error instead of the expected 401.
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export type Credentials = z.infer<typeof Credentials>;

/**
 * The front end never gets a token: it calls `me` and relies on the cookie.
 *
 * Two styles live side by side here, deliberately. `login` and `changePassword` are
 * JSON calls: the form stays in the application, the error shows under the field. SSO
 * cannot be one — it relies on browser redirects (`GET /api/auth/oidc/login`,
 * `/api/auth/callback`, `/api/auth/logout`) that cannot be consumed with fetch, and
 * therefore have no place in this contract.
 */
export const authContract = {
  me: oc
    .route({
      method: 'GET',
      path: '/auth/me',
      summary: 'User of the current session',
      tags: ['auth'],
    })
    .errors({
      UNAUTHORIZED: {
        status: 401,
        message: 'Missing or expired session',
      },
    })
    .output(SessionUser),

  providers: oc
    .route({
      method: 'GET',
      path: '/auth/providers',
      summary: 'Available sign-in methods',
      tags: ['auth'],
    })
    .output(AuthProviders),

  login: oc
    .route({
      method: 'POST',
      path: '/auth/session',
      summary: 'Opens a session with email and password',
      tags: ['auth'],
    })
    .input(Credentials)
    .errors({
      UNAUTHORIZED: {
        status: 401,
        message: 'Incorrect email or password',
      },
      FORBIDDEN: {
        status: 403,
        message: 'This account is not attached to any household',
      },
      TOO_MANY_REQUESTS: {
        status: 429,
        message: 'Too many attempts — try again in a few minutes',
      },
      NOT_IMPLEMENTED: {
        status: 501,
        message: 'Password sign-in is disabled on this deployment',
      },
    })
    .output(SessionUser),

  changePassword: oc
    .route({
      method: 'PUT',
      path: '/auth/password',
      summary: 'Sets or replaces the account password',
      tags: ['auth'],
    })
    .input(
      z.object({
        /** Required as soon as a password exists; omitted when setting the first one. */
        currentPassword: z.string().max(PASSWORD_MAX_LENGTH).optional(),
        newPassword: Password,
      }),
    )
    .errors({
      UNAUTHORIZED: { status: 401, message: 'Current password is incorrect' },
      UNPROCESSABLE: { status: 422, message: 'Password refused' },
      NOT_IMPLEMENTED: {
        status: 501,
        message: 'Password sign-in is disabled on this deployment',
      },
    })
    .output(z.object({ ok: z.literal(true) })),
};
