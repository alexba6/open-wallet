import { Injectable, Logger } from '@nestjs/common';
import type { OAuthScope } from '@open-wallet/contracts';
import { verifyPkce } from './crypto.js';
import { DEFAULT_SCOPES, isOAuthScope, OFFLINE_ACCESS } from './oauth.constants.js';
import { OAuthProtocolError } from './oauth.errors.js';
import { OAuthClientsService } from './oauth-clients.service.js';
import { OAuthFacesService } from './oauth-faces.service.js';
import { OAuthFlowStore } from './oauth-flow.store.js';
import { OAuthTokensService, type TokenResponse } from './oauth-tokens.service.js';
import { matchesRegisteredRedirect, withParams } from './redirect-uri.js';

/** `/authorize` parameters, as received in the query. */
export type AuthorizeParams = Partial<
  Record<
    | 'response_type'
    | 'client_id'
    | 'redirect_uri'
    | 'code_challenge'
    | 'code_challenge_method'
    | 'state'
    | 'scope'
    | 'resource',
    string
  >
>;

/**
 * Outcome of an authorization request.
 *
 * The distinction matters: until the client and its redirect address are established,
 * the error is shown here (`page`). Sending the browser to an unverified address would
 * turn this server into an open redirector. Once the address is established, the error
 * goes back to the client (`redirect`), which knows how to display it.
 */
export type AuthorizeOutcome =
  | { kind: 'consent'; requestId: string }
  | { kind: 'redirect'; location: string }
  | { kind: 'page'; status: number; message: string };

/** `/token` parameters, already decoded from the form. */
export type TokenParams = Partial<
  Record<
    | 'grant_type'
    | 'code'
    | 'redirect_uri'
    | 'code_verifier'
    | 'client_id'
    | 'refresh_token'
    | 'resource',
    string
  >
>;

function parseScopes(raw: string | undefined): { scopes: OAuthScope[]; offlineAccess: boolean } {
  const requested = (raw ?? '').split(' ').filter(Boolean);
  // An unknown scope is ignored rather than refused (RFC 6749, 3.3): a client asking
  // for more gets what this server can grant, and the consent screen shows the exact
  // list.
  const scopes = [...new Set(requested.filter(isOAuthScope))];
  return {
    scopes: scopes.length > 0 ? scopes : [...DEFAULT_SCOPES],
    offlineAccess: requested.includes(OFFLINE_ACCESS),
  };
}

@Injectable()
export class OAuthAuthorizationService {
  private readonly logger = new Logger(OAuthAuthorizationService.name);

  constructor(
    private readonly clients: OAuthClientsService,
    private readonly faces: OAuthFacesService,
    private readonly flow: OAuthFlowStore,
    private readonly tokens: OAuthTokensService,
  ) {}

  async authorize(params: AuthorizeParams): Promise<AuthorizeOutcome> {
    if (!params.client_id) {
      return { kind: 'page', status: 400, message: 'Missing client_id parameter.' };
    }

    let client: Awaited<ReturnType<OAuthClientsService['resolveForAuthorization']>>;
    try {
      client = await this.clients.resolveForAuthorization(params.client_id);
    } catch (error) {
      const message = error instanceof OAuthProtocolError ? error.description : 'Unknown client.';
      return { kind: 'page', status: 400, message };
    }

    const redirectUri = params.redirect_uri;
    if (!redirectUri || !matchesRegisteredRedirect(redirectUri, client.redirectUris)) {
      return {
        kind: 'page',
        status: 400,
        message:
          'Redirect address missing or not registered by this client: the authorization stops here.',
      };
    }

    // From here on, the redirect address is safe. The issuer returned in `iss` is the
    // one the client discovered, inferred from the targeted resource.
    const face = params.resource ? this.faces.forResource(params.resource) : undefined;
    const fail = (error: string, description: string): AuthorizeOutcome => ({
      kind: 'redirect',
      location: withParams(redirectUri, {
        error,
        error_description: description,
        state: params.state,
        iss: (face ?? this.faces.internal).issuer,
      }),
    });

    if (params.response_type !== 'code') {
      return fail('unsupported_response_type', 'Only response_type=code is supported.');
    }
    if (!params.code_challenge || params.code_challenge_method !== 'S256') {
      return fail('invalid_request', 'PKCE is required, with S256.');
    }
    if (!params.resource) {
      return fail('invalid_target', 'The resource parameter is required (RFC 8707).');
    }
    if (!face) {
      return fail('invalid_target', `Unknown resource: ${params.resource}.`);
    }

    const { scopes, offlineAccess } = parseScopes(params.scope);

    const requestId = await this.flow.saveRequest({
      clientRef: client.id,
      redirectUri,
      state: params.state,
      codeChallenge: params.code_challenge,
      scopes,
      offlineAccess,
      resource: face.resource,
      issuer: face.issuer,
    });

    return { kind: 'consent', requestId };
  }

  async exchange(params: TokenParams): Promise<TokenResponse> {
    if (!params.client_id) {
      throw new OAuthProtocolError('invalid_client', 'client_id missing.');
    }

    const client = await this.clients.findByClientId(params.client_id);
    if (!client) {
      throw new OAuthProtocolError('invalid_client', 'Unknown client.');
    }

    switch (params.grant_type) {
      case 'authorization_code':
        return this.exchangeCode(params, client.id);
      case 'refresh_token':
        if (!params.refresh_token) {
          throw new OAuthProtocolError('invalid_request', 'refresh_token missing.');
        }
        return this.tokens.refresh(params.refresh_token, client.id, params.resource);
      default:
        throw new OAuthProtocolError(
          'unsupported_grant_type',
          'Expected grant_type: authorization_code or refresh_token.',
        );
    }
  }

  private async exchangeCode(params: TokenParams, clientRef: string): Promise<TokenResponse> {
    const { code, code_verifier: verifier, redirect_uri: redirectUri } = params;

    if (!code || !verifier || !redirectUri) {
      throw new OAuthProtocolError(
        'invalid_request',
        'code, code_verifier and redirect_uri are required.',
      );
    }

    const data = await this.flow.consumeCode(code);

    if (!data) {
      // An already exchanged code coming back: someone else got hold of it. The grant
      // it produced is cut off (RFC 6749, 4.1.2).
      const grantId = await this.flow.grantOfUsedCode(code);
      if (grantId) {
        await this.tokens.revokeGrant(grantId);
        this.logger.warn(`Authorization code replayed: grant ${grantId} revoked.`);
      }
      throw new OAuthProtocolError('invalid_grant', 'Unknown, expired or already used code.');
    }

    if (data.clientRef !== clientRef) {
      throw new OAuthProtocolError('invalid_grant', 'This code was not issued to this client.');
    }
    if (data.redirectUri !== redirectUri) {
      throw new OAuthProtocolError('invalid_grant', 'redirect_uri differs from the request.');
    }
    if (!verifyPkce(verifier, data.codeChallenge)) {
      throw new OAuthProtocolError('invalid_grant', 'Invalid code_verifier.');
    }
    if (params.resource !== undefined && params.resource !== data.resource) {
      throw new OAuthProtocolError('invalid_target', 'Resource differs from the authorized one.');
    }

    const { grantId, tokens } = await this.tokens.createGrant({
      clientRef,
      userId: data.userId,
      tenantId: data.tenantId,
      scopes: data.scopes,
      offlineAccess: data.offlineAccess,
      resource: data.resource,
    });

    await this.flow.rememberUsedCode(code, grantId);
    return tokens;
  }
}
