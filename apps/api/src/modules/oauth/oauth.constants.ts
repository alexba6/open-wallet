import { type MembershipRole, OAUTH_SCOPES, type OAuthScope } from '@open-wallet/contracts';

/** Protocol scope that entitles to a refresh token. */
export const OFFLINE_ACCESS = 'offline_access';

/** Path of the protected resource, appended to each issuing origin. */
export const MCP_RESOURCE_PATH = '/api/mcp';

/** A request lives for the duration of a sign-in and a consent. */
export const AUTHORIZATION_REQUEST_TTL_SECONDS = 600;

/** A code only serves the immediate exchange that follows the redirect. */
export const AUTHORIZATION_CODE_TTL_SECONDS = 60;

/**
 * How long a consumed code remains recognizable. A code presented a second time within
 * this delay signals an interception: the grant it produced is revoked.
 */
export const USED_CODE_MEMORY_SECONDS = 600;

/**
 * One hour: enough for a conversation, short enough for a stolen token to expire
 * quickly. The client renews it on its own with its refresh token.
 */
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;

/** Thirty days without use, and the client must ask for consent again. */
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * Readable prefixes: a token leaking into a log or a ticket is recognizable at first
 * glance, and a secret scanner can spot it.
 */
export const ACCESS_TOKEN_PREFIX = 'owa_';
export const REFRESH_TOKEN_PREFIX = 'owr_';
export const DCR_CLIENT_PREFIX = 'owc_';

/**
 * What a role allows to grant. A client can never receive more than the person
 * consenting has: a viewer does not open write access to a third party.
 */
const GRANTABLE: Record<MembershipRole, readonly OAuthScope[]> = {
  VIEWER: ['wallet:read'],
  MEMBER: ['wallet:read', 'wallet:write'],
  ADMIN: OAUTH_SCOPES,
  OWNER: OAUTH_SCOPES,
};

export function grantableScopes(role: MembershipRole): OAuthScope[] {
  return [...GRANTABLE[role]];
}

/** Scopes requested by default when the client specifies none. */
export const DEFAULT_SCOPES: OAuthScope[] = ['wallet:read'];

export function isOAuthScope(value: string): value is OAuthScope {
  return (OAUTH_SCOPES as readonly string[]).includes(value);
}
