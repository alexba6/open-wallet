import { oc } from '@orpc/contract';
import { z } from 'zod';
import { MembershipRole } from './auth';
import { Uuid } from './primitives';

/**
 * Grants given to MCP clients.
 *
 * open-wallet is its own OAuth authorization server. The protocol itself
 * (`/api/oauth/authorize`, `/token`, `/register`, the `.well-known` documents) lives
 * outside this contract: it is made of redirects and `x-www-form-urlencoded`, consumed
 * by the MCP client and not by the front end. What is here is what the consent screen
 * and the "Connected applications" screen ask of the API.
 */

/**
 * What a client can obtain, from weakest to strongest.
 *
 * `offline_access` (the refresh token) is not part of it: it is a protocol detail the
 * screen should not ask the user to choose.
 */
export const OAuthScope = z.enum(['wallet:read', 'wallet:write', 'household:admin']);
export type OAuthScope = z.infer<typeof OAuthScope>;
export const OAUTH_SCOPES = OAuthScope.options;

export const OAuthClientView = z.object({
  name: z.string(),
  clientUri: z.string().nullable(),
  logoUri: z.string().nullable(),
  /**
   * `true` when the client's identity is a URL whose document was read (CIMD); `false`
   * when it registered itself and its name is only a declaration.
   */
  verifiedIdentity: z.boolean(),
});

export const ConsentHousehold = z.object({
  tenantId: Uuid,
  name: z.string(),
  role: MembershipRole,
  /** Scopes this role can grant in this household. */
  grantableScopes: z.array(OAuthScope),
});

export const AuthorizationRequestView = z.object({
  id: z.string(),
  client: OAuthClientView,
  /** Host the browser will go back to: it is the one that will receive the access. */
  redirectHost: z.string(),
  /**
   * Return to the computer itself (`localhost`, `127.0.0.1`). Any local program can
   * listen on a port: the screen must point it out.
   */
  loopbackRedirect: z.boolean(),
  requestedScopes: z.array(OAuthScope),
  /** Long-lived access requested (refresh token). */
  offlineAccess: z.boolean(),
  households: z.array(ConsentHousehold),
  activeTenantId: Uuid,
  expiresAt: z.iso.datetime(),
});

export const ConsentDecision = z.object({
  /** Where the browser must go next: the client, with a code or a refusal. */
  redirectTo: z.string(),
});

export const ConnectedApplication = z.object({
  id: Uuid,
  client: OAuthClientView,
  tenantId: Uuid,
  tenantName: z.string(),
  scopes: z.array(OAuthScope),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});

/** The addresses to enter in an MCP client, one per face of the server. */
export const McpEndpoints = z.object({
  /** For Claude's servers (claude.ai); `null` if no public address is configured. */
  publicUrl: z.url().nullable(),
  /** For a local client such as Claude Code. */
  internalUrl: z.url(),
});

export type McpEndpoints = z.infer<typeof McpEndpoints>;
export type OAuthClientView = z.infer<typeof OAuthClientView>;
export type ConsentHousehold = z.infer<typeof ConsentHousehold>;
export type AuthorizationRequestView = z.infer<typeof AuthorizationRequestView>;
export type ConsentDecision = z.infer<typeof ConsentDecision>;
export type ConnectedApplication = z.infer<typeof ConnectedApplication>;

const RequestErrors = {
  NOT_FOUND: { status: 404, message: 'Request expired or unknown' },
  FORBIDDEN: { status: 403, message: 'You do not belong to this household' },
  UNPROCESSABLE: { status: 422, message: 'Scopes cannot be granted' },
} as const;

export const oauthContract = {
  getRequest: oc
    .route({
      method: 'GET',
      path: '/oauth/requests/{id}',
      summary: 'Authorization request awaiting consent',
      tags: ['oauth'],
    })
    .input(z.object({ id: z.string().min(1).max(100) }))
    .errors(RequestErrors)
    .output(AuthorizationRequestView),

  approve: oc
    .route({
      method: 'POST',
      path: '/oauth/requests/{id}/approve',
      summary: 'Grants the request and sends the browser back to the client',
      tags: ['oauth'],
    })
    .input(
      z.object({
        id: z.string().min(1).max(100),
        tenantId: Uuid,
        scopes: z.array(OAuthScope).min(1),
      }),
    )
    .errors(RequestErrors)
    .output(ConsentDecision),

  deny: oc
    .route({
      method: 'POST',
      path: '/oauth/requests/{id}/deny',
      summary: 'Denies the request and sends the browser back to the client',
      tags: ['oauth'],
    })
    .input(z.object({ id: z.string().min(1).max(100) }))
    .errors({ NOT_FOUND: RequestErrors.NOT_FOUND })
    .output(ConsentDecision),

  grants: oc
    .route({
      method: 'GET',
      path: '/oauth/grants',
      summary: 'Applications connected to the account, across all households',
      tags: ['oauth'],
    })
    .output(z.array(ConnectedApplication)),

  endpoints: oc
    .route({
      method: 'GET',
      path: '/oauth/endpoints',
      summary: 'MCP server addresses to enter in the assistant',
      tags: ['oauth'],
    })
    .output(McpEndpoints),

  revokeGrant: oc
    .route({
      method: 'DELETE',
      path: '/oauth/grants/{id}',
      summary: 'Removes the access of an application, tokens included',
      tags: ['oauth'],
    })
    .input(z.object({ id: Uuid }))
    .errors({ NOT_FOUND: { status: 404, message: 'Application not found' } })
    .output(z.object({ id: Uuid })),
};
