import { Injectable, Logger } from '@nestjs/common';
import type { MembershipRole, OAuthScope } from '@open-wallet/contracts';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { randomToken, sha256 } from './crypto.js';
import {
  ACCESS_TOKEN_PREFIX,
  ACCESS_TOKEN_TTL_SECONDS,
  grantableScopes,
  isOAuthScope,
  OFFLINE_ACCESS,
  REFRESH_TOKEN_PREFIX,
  REFRESH_TOKEN_TTL_SECONDS,
} from './oauth.constants.js';
import { OAuthProtocolError } from './oauth.errors.js';

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token?: string;
  scope: string;
}

/** What a valid access token establishes for the request carrying it. */
export interface AccessTokenIdentity {
  grantId: string;
  userId: string;
  tenantId: string;
  /** Effective scopes: those of the grant, bounded by the current role. */
  scopes: OAuthScope[];
  role: MembershipRole;
  /** Name of the authorized client, to trace its actions in the audit log. */
  clientName: string;
}

/** A token is only touched to update "last used" once a minute. */
const LAST_USED_RESOLUTION_MS = 60_000;

@Injectable()
export class OAuthTokensService {
  private readonly logger = new Logger(OAuthTokensService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Creates the grant and its first tokens, when the code is exchanged. */
  async createGrant(input: {
    clientRef: string;
    userId: string;
    tenantId: string;
    scopes: OAuthScope[];
    offlineAccess: boolean;
    resource: string;
  }): Promise<{ grantId: string; tokens: TokenResponse }> {
    const grant = await this.prisma.system.oAuthGrant.create({
      data: {
        clientId: input.clientRef,
        userId: input.userId,
        tenantId: input.tenantId,
        scopes: input.offlineAccess ? [...input.scopes, OFFLINE_ACCESS] : input.scopes,
        resource: input.resource,
      },
    });

    const tokens = await this.issue(grant.id, input.scopes, input.offlineAccess);
    await this.prisma.system.oAuthClient.update({
      where: { id: input.clientRef },
      data: { lastUsedAt: new Date() },
    });

    return { grantId: grant.id, tokens };
  }

  /**
   * Exchanges a refresh token for a new pair.
   *
   * Rotation is mandatory for a public client (OAuth 2.1): the old token is marked as
   * consumed, and presenting it again revokes the whole grant. A thief and the
   * legitimate client cannot both use it without the second one cutting off the first.
   */
  async refresh(
    refreshToken: string,
    clientRef: string,
    resource?: string,
  ): Promise<TokenResponse> {
    const token = await this.prisma.system.oAuthToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { grant: true },
    });

    if (token?.kind !== 'REFRESH') {
      throw new OAuthProtocolError('invalid_grant', 'Unknown refresh token.');
    }

    const { grant } = token;

    if (grant.clientId !== clientRef) {
      throw new OAuthProtocolError('invalid_grant', 'This token does not belong to this client.');
    }
    if (grant.revokedAt) {
      throw new OAuthProtocolError('invalid_grant', 'Grant revoked.');
    }
    if (resource !== undefined && resource !== grant.resource) {
      throw new OAuthProtocolError('invalid_target', 'Resource differs from the authorized one.');
    }
    if (token.expiresAt.getTime() <= Date.now()) {
      throw new OAuthProtocolError('invalid_grant', 'Refresh token expired.');
    }

    // Conditional marking: two simultaneous exchanges of the same token cannot both
    // succeed.
    const claimed = await this.prisma.system.oAuthToken.updateMany({
      where: { id: token.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    if (claimed.count === 0) {
      await this.revokeGrant(grant.id);
      this.logger.warn(`Refresh token replayed on grant ${grant.id}: grant revoked.`);
      throw new OAuthProtocolError('invalid_grant', 'Token already used: grant revoked.');
    }

    // The expired tokens of this grant are no longer useful.
    await this.prisma.system.oAuthToken.deleteMany({
      where: { grantId: grant.id, expiresAt: { lt: new Date() } },
    });

    const scopes = grant.scopes.filter(isOAuthScope);
    return this.issue(grant.id, scopes, true);
  }

  /** Grant cut off, tokens deleted: immediate effect. */
  async revokeGrant(grantId: string): Promise<void> {
    await this.prisma.system.$transaction([
      this.prisma.system.oAuthGrant.update({
        where: { id: grantId },
        data: { revokedAt: new Date() },
      }),
      this.prisma.system.oAuthToken.deleteMany({ where: { grantId } }),
    ]);
  }

  /**
   * Revocation requested by the client (RFC 7009). An unknown token, or one from
   * another client, is silently ignored: the response must teach nothing to someone
   * trying tokens at random.
   */
  async revokeToken(rawToken: string, clientRef: string): Promise<void> {
    const token = await this.prisma.system.oAuthToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { grant: true },
    });

    if (!token || token.grant.clientId !== clientRef) {
      return;
    }

    if (token.kind === 'REFRESH') {
      await this.revokeGrant(token.grantId);
      return;
    }

    await this.prisma.system.oAuthToken.delete({ where: { id: token.id } });
  }

  /**
   * Validates an access token for a given resource.
   *
   * The role in the household is re-read every time, as for a session: a removed member
   * loses access immediately, and a lowered role bounds the scopes without asking for
   * consent again.
   */
  async verifyAccessToken(rawToken: string, resource: string): Promise<AccessTokenIdentity | null> {
    if (!rawToken.startsWith(ACCESS_TOKEN_PREFIX)) {
      return null;
    }

    const token = await this.prisma.system.oAuthToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { grant: { include: { client: { select: { name: true } } } } },
    });

    if (
      token?.kind !== 'ACCESS' ||
      token.expiresAt.getTime() <= Date.now() ||
      token.grant.revokedAt ||
      token.grant.resource !== resource
    ) {
      return null;
    }

    const { grant } = token;

    const membership = await this.prisma.system.membership.findUnique({
      where: { tenantId_userId: { tenantId: grant.tenantId, userId: grant.userId } },
      select: { role: true },
    });

    if (!membership) {
      return null;
    }

    const allowed = new Set(grantableScopes(membership.role));
    const scopes = grant.scopes.filter(isOAuthScope).filter((scope) => allowed.has(scope));

    if (!grant.lastUsedAt || Date.now() - grant.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
      await this.prisma.system.oAuthGrant.update({
        where: { id: grant.id },
        data: { lastUsedAt: new Date() },
      });
    }

    return {
      grantId: grant.id,
      userId: grant.userId,
      tenantId: grant.tenantId,
      scopes,
      role: membership.role,
      clientName: grant.client.name,
    };
  }

  private async issue(
    grantId: string,
    scopes: OAuthScope[],
    withRefresh: boolean,
  ): Promise<TokenResponse> {
    const accessToken = randomToken(ACCESS_TOKEN_PREFIX);
    const refreshToken = withRefresh ? randomToken(REFRESH_TOKEN_PREFIX) : undefined;
    const now = Date.now();

    await this.prisma.system.oAuthToken.createMany({
      data: [
        {
          grantId,
          kind: 'ACCESS',
          tokenHash: sha256(accessToken),
          expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
        },
        ...(refreshToken
          ? [
              {
                grantId,
                kind: 'REFRESH' as const,
                tokenHash: sha256(refreshToken),
                expiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
              },
            ]
          : []),
      ],
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
      scope: [...scopes, ...(withRefresh ? [OFFLINE_ACCESS] : [])].join(' '),
    };
  }
}
