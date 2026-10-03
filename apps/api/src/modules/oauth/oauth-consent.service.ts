import { Injectable } from '@nestjs/common';
import type {
  AuthorizationRequestView,
  ConnectedApplication,
  ConsentDecision,
  OAuthClientView,
  OAuthScope,
} from '@open-wallet/contracts';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { grantableScopes, isOAuthScope } from './oauth.constants.js';
import type { OAuthClient } from './oauth-clients.service.js';
import { OAuthFlowStore, type PendingAuthorization } from './oauth-flow.store.js';
import { OAuthTokensService } from './oauth-tokens.service.js';
import { isLoopbackRedirect, withParams } from './redirect-uri.js';

function clientView(client: OAuthClient): OAuthClientView {
  return {
    name: client.name,
    clientUri: client.clientUri,
    logoUri: client.logoUri,
    verifiedIdentity: client.kind === 'CIMD',
  };
}

/**
 * The consent screen and the "Connected applications" screen.
 *
 * All these operations go through the user's session, never through an OAuth token: a
 * client can neither authorize itself nor list the others.
 */
@Injectable()
export class OAuthConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flow: OAuthFlowStore,
    private readonly tokens: OAuthTokensService,
  ) {}

  async getRequest(id: string): Promise<AuthorizationRequestView> {
    const request = await this.requireRequest(id);
    const userId = RequestContextStorage.requireUserId();

    const [client, memberships] = await Promise.all([
      this.prisma.system.oAuthClient.findUniqueOrThrow({ where: { id: request.clientRef } }),
      this.prisma.system.membership.findMany({
        where: { userId },
        include: { tenant: { select: { name: true } } },
        orderBy: { joinedAt: 'asc' },
      }),
    ]);

    return {
      id,
      client: clientView(client),
      redirectHost: new URL(request.redirectUri).host,
      loopbackRedirect: isLoopbackRedirect(request.redirectUri),
      requestedScopes: request.scopes,
      offlineAccess: request.offlineAccess,
      households: memberships.map((membership) => ({
        tenantId: membership.tenantId,
        name: membership.tenant.name,
        role: membership.role,
        grantableScopes: grantableScopes(membership.role),
      })),
      activeTenantId: RequestContextStorage.requireTenantId(),
      expiresAt: new Date(request.expiresAt).toISOString(),
    };
  }

  async approve(id: string, tenantId: string, scopes: OAuthScope[]): Promise<ConsentDecision> {
    const userId = RequestContextStorage.requireUserId();
    const pending = await this.requireRequest(id);

    const membership = await this.prisma.system.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { role: true },
    });

    if (!membership) {
      throw LedgerErrors.forbidden('You do not belong to this household.');
    }

    const grantable = new Set(grantableScopes(membership.role));
    const requested = new Set(pending.scopes);
    const refused = scopes.filter((scope) => !grantable.has(scope) || !requested.has(scope));

    if (refused.length > 0) {
      throw LedgerErrors.unprocessable(
        `Scopes that cannot be granted here: ${refused.join(', ')}. They exceed the request or your role in this household.`,
      );
    }

    // Only consumed now: a refused validation leaves the request in place, so the user
    // can correct their choice.
    const request = await this.flow.consumeRequest(id);
    if (!request) {
      throw LedgerErrors.notFound('Request expired or already handled.');
    }

    const code = await this.flow.issueCode({
      clientRef: request.clientRef,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      userId,
      tenantId,
      scopes: [...new Set(scopes)],
      offlineAccess: request.offlineAccess,
      resource: request.resource,
    });

    return {
      redirectTo: withParams(request.redirectUri, {
        code,
        state: request.state,
        iss: request.issuer,
      }),
    };
  }

  async deny(id: string): Promise<ConsentDecision> {
    const request = await this.flow.consumeRequest(id);
    if (!request) {
      throw LedgerErrors.notFound('Request expired or already handled.');
    }

    return {
      redirectTo: withParams(request.redirectUri, {
        error: 'access_denied',
        error_description: 'The user denied access.',
        state: request.state,
        iss: request.issuer,
      }),
    };
  }

  async listGrants(): Promise<ConnectedApplication[]> {
    const userId = RequestContextStorage.requireUserId();

    const grants = await this.prisma.system.oAuthGrant.findMany({
      where: { userId, revokedAt: null },
      include: { client: true, tenant: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });

    return grants.map((grant) => ({
      id: grant.id,
      client: clientView(grant.client),
      tenantId: grant.tenantId,
      tenantName: grant.tenant.name,
      scopes: grant.scopes.filter(isOAuthScope),
      createdAt: grant.createdAt.toISOString(),
      lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
    }));
  }

  async revokeGrant(id: string): Promise<{ id: string }> {
    const userId = RequestContextStorage.requireUserId();

    const grant = await this.prisma.system.oAuthGrant.findFirst({
      where: { id, userId, revokedAt: null },
      select: { id: true },
    });

    if (!grant) {
      throw LedgerErrors.notFound('Application not found.');
    }

    await this.tokens.revokeGrant(grant.id);
    return { id: grant.id };
  }

  private async requireRequest(id: string): Promise<PendingAuthorization> {
    const request = await this.flow.getRequest(id);
    if (!request) {
      throw LedgerErrors.notFound('Request expired or already handled.');
    }
    return request;
  }
}
