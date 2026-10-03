import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { parseServerEnv } from '@open-wallet/config';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { CimdFetcher } from '../src/modules/oauth/cimd.fetcher.js';
import { OAuthTokensService } from '../src/modules/oauth/oauth-tokens.service.js';
import { PasswordService } from '../src/shared/auth/password.service.js';
import { SERVER_ENV } from '../src/shared/config/env.module.js';
import { applyGlobalPrefix } from '../src/shared/http/global-prefix.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';
import { RedisService } from '../src/shared/redis/redis.service.js';

/**
 * OAuth authorization server, end to end.
 *
 * Only PostgreSQL and Redis are required (`pnpm infra:up`). The CIMD document is served
 * by a fake reader: the test never reaches the Internet.
 */

const INTERNAL = 'http://localhost:3000';
const PUBLIC_HOST = 'mcp.example.test';
const PUBLIC = `https://${PUBLIC_HOST}`;
const INTERNAL_RESOURCE = `${INTERNAL}/api/mcp`;
const PUBLIC_RESOURCE = `${PUBLIC}/api/mcp`;

const CLIENT_CALLBACK = 'https://client.example.test/callback';
const CIMD_ID = 'https://claude.example.test/oauth/client-metadata.json';

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** One CIMD document per identifier; `undefined` simulates an unreachable host. */
const cimdDocuments = new Map<string, unknown>();
const fakeCimd = {
  async fetch(url: URL): Promise<unknown> {
    const document = cimdDocuments.get(url.toString());
    if (document === undefined) {
      throw new Error('unreachable');
    }
    return document;
  },
};

describe('OAuth authorization server', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let tokens: OAuthTokensService;
  let http: ReturnType<typeof request>;

  const suffix = randomUUID().slice(0, 8);
  const email = `oauth-${suffix}@open-wallet.local`;
  const password = `correct-horse-${suffix}`;
  const userId = randomUUID();
  const ownedTenant = randomUUID();
  const viewerTenant = randomUUID();
  const foreignTenant = randomUUID();
  let cookie: string[] = [];
  let clientId = '';
  const clientIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SERVER_ENV)
      .useFactory({
        factory: () => ({ ...parseServerEnv(), APP_URL: INTERNAL, OAUTH_PUBLIC_URL: PUBLIC }),
      })
      .overrideProvider(CimdFetcher)
      .useValue(fakeCimd)
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    applyGlobalPrefix(app);
    app.use(cookieParser(app.get<{ SESSION_SECRET?: string }>(SERVER_ENV).SESSION_SECRET));
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    tokens = app.get(OAuthTokensService);
    http = request(app.getHttpServer());
    await redis.ping();

    await prisma.system.tenant.createMany({
      data: [
        { id: ownedTenant, name: 'Main household', slug: `oauth-a-${suffix}` },
        { id: viewerTenant, name: 'Read-only household', slug: `oauth-b-${suffix}` },
        { id: foreignTenant, name: 'Foreign household', slug: `oauth-c-${suffix}` },
      ],
    });
    await prisma.system.user.create({
      data: {
        id: userId,
        email,
        passwordHash: await app.get(PasswordService).hash(password),
        passwordUpdatedAt: new Date(),
      },
    });
    await prisma.system.membership.createMany({
      data: [
        { tenantId: ownedTenant, userId, role: 'OWNER' },
        { tenantId: viewerTenant, userId, role: 'VIEWER' },
      ],
    });

    const login = await http.post('/api/auth/session').send({ email, password }).expect(200);
    cookie = login.headers['set-cookie'] as unknown as string[];

    const registered = await http
      .post('/api/oauth/register')
      .set('Content-Type', 'application/json')
      .send({ client_name: 'Test client', redirect_uris: [CLIENT_CALLBACK] })
      .expect(201);
    clientId = registered.body.client_id;
    clientIds.push(clientId);
  }, 30_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.system.user.deleteMany({ where: { id: userId } });
      await prisma.system.tenant.deleteMany({
        where: { id: { in: [ownedTenant, viewerTenant, foreignTenant] } },
      });
      await prisma.system.oAuthClient.deleteMany({ where: { clientId: { in: clientIds } } });
    }
    await app?.close();
  });

  // ── Helpers ────────────────────────────────────────────────────────────────

  interface FlowOptions {
    client?: string;
    redirectUri?: string;
    scope?: string;
    resource?: string;
    state?: string;
    challenge?: string;
  }

  /**
   * `/authorize`, then the request identifier, extracted from the redirect to the
   * screen.
   */
  async function startAuthorization(options: FlowOptions = {}): Promise<string> {
    const response = await http
      .get('/api/oauth/authorize')
      .query({
        response_type: 'code',
        client_id: options.client ?? clientId,
        redirect_uri: options.redirectUri ?? CLIENT_CALLBACK,
        code_challenge: options.challenge ?? pkce().challenge,
        code_challenge_method: 'S256',
        state: options.state ?? 'client-state',
        scope: options.scope ?? 'wallet:read wallet:write offline_access',
        resource: options.resource ?? INTERNAL_RESOURCE,
      })
      .expect(302);

    const location = new URL(response.headers.location as string);
    expect(`${location.origin}${location.pathname}`).toBe(`${INTERNAL}/oauth/consent`);
    return location.searchParams.get('request') as string;
  }

  function approve(requestId: string, scopes: string[], tenantId: string = ownedTenant) {
    return http
      .post(`/api/oauth/requests/${requestId}/approve`)
      .set('Cookie', cookie)
      .send({ tenantId, scopes });
  }

  function codeOf(redirectTo: string): string {
    return new URL(redirectTo).searchParams.get('code') as string;
  }

  function tokenRequest(form: Record<string, string>) {
    return http.post('/api/oauth/token').type('form').send(form);
  }

  /** Full flow up to the tokens. */
  async function obtainTokens(
    options: FlowOptions & { scopes?: string[]; tenantId?: string } = {},
  ) {
    const { verifier, challenge } = pkce();
    const requestId = await startAuthorization({ ...options, challenge });
    const decision = await approve(
      requestId,
      options.scopes ?? ['wallet:read', 'wallet:write'],
      options.tenantId,
    ).expect(200);
    const code = codeOf(decision.body.redirectTo);
    const response = await tokenRequest({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: options.redirectUri ?? CLIENT_CALLBACK,
      client_id: options.client ?? clientId,
    }).expect(200);
    return { code, verifier, body: response.body };
  }

  // ── Discovery ─────────────────────────────────────────────────────────────

  describe('discovery documents', () => {
    it('vary with the face of the request', async () => {
      const internal = await http.get('/.well-known/oauth-authorization-server').expect(200);
      expect(internal.body.issuer).toBe(INTERNAL);
      expect(internal.body.token_endpoint).toBe(`${INTERNAL}/api/oauth/token`);

      const external = await http
        .get('/.well-known/oauth-authorization-server')
        .set('Host', PUBLIC_HOST)
        .expect(200);
      expect(external.body.issuer).toBe(PUBLIC);
      expect(external.body.token_endpoint).toBe(`${PUBLIC}/api/oauth/token`);
      // Authorization stays on the internal address, whatever the face.
      expect(external.body.authorization_endpoint).toBe(`${INTERNAL}/api/oauth/authorize`);
    });

    it('announces what Claude requires to pick CIMD', async () => {
      const { body } = await http.get('/.well-known/oauth-authorization-server').expect(200);
      expect(body.client_id_metadata_document_supported).toBe(true);
      expect(body.token_endpoint_auth_methods_supported).toEqual(['none']);
      expect(body.code_challenge_methods_supported).toEqual(['S256']);
      expect(body.scopes_supported).toContain('offline_access');
    });

    it('serves the protected resource under its two paths', async () => {
      for (const path of [
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/api/mcp',
      ]) {
        const { body } = await http.get(path).set('Host', PUBLIC_HOST).expect(200);
        expect(body.resource).toBe(PUBLIC_RESOURCE);
        expect(body.authorization_servers).toEqual([PUBLIC]);
      }
    });

    it('stays outside the /api prefix', async () => {
      await http.get('/api/.well-known/oauth-authorization-server').expect(404);
    });
  });

  // ── Dynamic registration ──────────────────────────────────────────────

  describe('POST /api/oauth/register', () => {
    it('issues a public identifier', async () => {
      const { body } = await http
        .post('/api/oauth/register')
        .set('Content-Type', 'application/json')
        .send({ redirect_uris: ['http://localhost/callback'], token_endpoint_auth_method: 'none' })
        .expect(201);
      clientIds.push(body.client_id);
      expect(body.client_id).toMatch(/^owc_/);
      expect(body.token_endpoint_auth_method).toBe('none');
      expect(body).not.toHaveProperty('client_secret');
    });

    it('refuses an HTTP redirect address outside the loopback', async () => {
      const { body } = await http
        .post('/api/oauth/register')
        .set('Content-Type', 'application/json')
        .send({ redirect_uris: ['http://example.invalid/cb'] })
        .expect(400);
      expect(body.error).toBe('invalid_redirect_uri');
    });

    it('refuses a confidential client', async () => {
      const { body } = await http
        .post('/api/oauth/register')
        .set('Content-Type', 'application/json')
        .send({
          redirect_uris: [CLIENT_CALLBACK],
          token_endpoint_auth_method: 'client_secret_basic',
        })
        .expect(400);
      expect(body.error).toBe('invalid_client_metadata');
    });
  });

  // ── /authorize ────────────────────────────────────────────────────────────

  describe('GET /api/oauth/authorize', () => {
    it('never redirects to an unknown client', async () => {
      const response = await http
        .get('/api/oauth/authorize')
        .query({ client_id: 'owc_unknown', redirect_uri: CLIENT_CALLBACK })
        .expect(400);
      expect(response.headers.location).toBeUndefined();
    });

    it('never redirects to an unregistered address', async () => {
      const response = await http
        .get('/api/oauth/authorize')
        .query({ client_id: clientId, redirect_uri: 'https://attacker.example.test/cb' })
        .expect(400);
      expect(response.headers.location).toBeUndefined();
    });

    it('returns errors to the client once its address is established', async () => {
      const response = await http
        .get('/api/oauth/authorize')
        .query({
          response_type: 'code',
          client_id: clientId,
          redirect_uri: CLIENT_CALLBACK,
          state: 'xyz',
          resource: INTERNAL_RESOURCE,
        })
        .expect(302);
      const location = new URL(response.headers.location as string);
      expect(location.origin + location.pathname).toBe(CLIENT_CALLBACK);
      expect(location.searchParams.get('error')).toBe('invalid_request');
      expect(location.searchParams.get('state')).toBe('xyz');
      expect(location.searchParams.get('iss')).toBe(INTERNAL);
    });

    it('requires a known resource', async () => {
      const response = await http
        .get('/api/oauth/authorize')
        .query({
          response_type: 'code',
          client_id: clientId,
          redirect_uri: CLIENT_CALLBACK,
          code_challenge: pkce().challenge,
          code_challenge_method: 'S256',
          resource: 'https://other.example.test/api/mcp',
        })
        .expect(302);
      expect(new URL(response.headers.location as string).searchParams.get('error')).toBe(
        'invalid_target',
      );
    });
  });

  // ── Consent ──────────────────────────────────────────────────────────

  describe('consent screen', () => {
    it('requires a session', async () => {
      const requestId = await startAuthorization();
      await http.get(`/api/oauth/requests/${requestId}`).expect(401);
    });

    it('presents the request and what each household allows', async () => {
      const requestId = await startAuthorization();
      const { body } = await http
        .get(`/api/oauth/requests/${requestId}`)
        .set('Cookie', cookie)
        .expect(200);

      expect(body.client.name).toBe('Test client');
      expect(body.client.verifiedIdentity).toBe(false);
      expect(body.redirectHost).toBe('client.example.test');
      expect(body.requestedScopes).toEqual(['wallet:read', 'wallet:write']);
      expect(body.offlineAccess).toBe(true);

      const byTenant = Object.fromEntries(
        body.households.map((h: { tenantId: string; grantableScopes: string[] }) => [
          h.tenantId,
          h.grantableScopes,
        ]),
      );
      expect(byTenant[ownedTenant]).toEqual(['wallet:read', 'wallet:write', 'household:admin']);
      expect(byTenant[viewerTenant]).toEqual(['wallet:read']);
      expect(byTenant[foreignTenant]).toBeUndefined();
    });

    it('refuses a household one is not a member of', async () => {
      const requestId = await startAuthorization();
      const { body } = await approve(requestId, ['wallet:read'], foreignTenant).expect(403);
      expect(body.code).toBe('FORBIDDEN');
    });

    it('bounds the scopes to the role, without consuming the request', async () => {
      const requestId = await startAuthorization();
      await approve(requestId, ['wallet:write'], viewerTenant).expect(422);
      // The corrected choice goes through: the request was still waiting.
      await approve(requestId, ['wallet:read'], viewerTenant).expect(200);
    });

    it('grants no more than requested', async () => {
      const requestId = await startAuthorization({ scope: 'wallet:read' });
      await approve(requestId, ['wallet:read', 'household:admin']).expect(422);
    });

    it('returns a refusal to the client', async () => {
      const requestId = await startAuthorization({ state: 'denied' });
      const { body } = await http
        .post(`/api/oauth/requests/${requestId}/deny`)
        .set('Cookie', cookie)
        .expect(200);
      const location = new URL(body.redirectTo);
      expect(location.searchParams.get('error')).toBe('access_denied');
      expect(location.searchParams.get('state')).toBe('denied');
      // The request is closed.
      await approve(requestId, ['wallet:read']).expect(404);
    });

    it('returns the code with state and iss', async () => {
      const requestId = await startAuthorization({ state: 'abc' });
      const { body } = await approve(requestId, ['wallet:read']).expect(200);
      const location = new URL(body.redirectTo);
      expect(location.searchParams.get('code')).toBeTruthy();
      expect(location.searchParams.get('state')).toBe('abc');
      expect(location.searchParams.get('iss')).toBe(INTERNAL);
    });
  });

  // ── /token ────────────────────────────────────────────────────────────────

  describe('POST /api/oauth/token', () => {
    it('exchanges a code for tokens bound to the resource', async () => {
      const { body } = await obtainTokens();
      expect(body.access_token).toMatch(/^owa_/);
      expect(body.refresh_token).toMatch(/^owr_/);
      expect(body.token_type).toBe('Bearer');
      expect(body.scope).toBe('wallet:read wallet:write offline_access');

      const identity = await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE);
      expect(identity).toMatchObject({ userId, tenantId: ownedTenant, role: 'OWNER' });
      expect(identity?.scopes).toEqual(['wallet:read', 'wallet:write']);
    });

    it('refuses a token presented to another resource', async () => {
      const { body } = await obtainTokens();
      expect(await tokens.verifyAccessToken(body.access_token, PUBLIC_RESOURCE)).toBeNull();
    });

    it('binds the tokens of the public face to the public resource', async () => {
      const { body } = await obtainTokens({ resource: PUBLIC_RESOURCE });
      expect(await tokens.verifyAccessToken(body.access_token, PUBLIC_RESOURCE)).not.toBeNull();
      expect(await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE)).toBeNull();
    });

    it('issues no refresh token without offline_access', async () => {
      const { body } = await obtainTokens({ scope: 'wallet:read', scopes: ['wallet:read'] });
      expect(body.refresh_token).toBeUndefined();
      expect(body.scope).toBe('wallet:read');
    });

    it('refuses a wrong code_verifier', async () => {
      const requestId = await startAuthorization();
      const decision = await approve(requestId, ['wallet:read']).expect(200);
      const { body } = await tokenRequest({
        grant_type: 'authorization_code',
        code: codeOf(decision.body.redirectTo),
        code_verifier: pkce().verifier,
        redirect_uri: CLIENT_CALLBACK,
        client_id: clientId,
      }).expect(400);
      expect(body.error).toBe('invalid_grant');
    });

    it('refuses a different redirect_uri', async () => {
      const { verifier, challenge } = pkce();
      const requestId = await startAuthorization({ challenge });
      const decision = await approve(requestId, ['wallet:read']).expect(200);
      const { body } = await tokenRequest({
        grant_type: 'authorization_code',
        code: codeOf(decision.body.redirectTo),
        code_verifier: verifier,
        redirect_uri: 'https://client.example.test/other',
        client_id: clientId,
      }).expect(400);
      expect(body.error).toBe('invalid_grant');
    });

    it('revokes the grant when a code is replayed', async () => {
      const { code, verifier, body } = await obtainTokens();
      const replay = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: CLIENT_CALLBACK,
        client_id: clientId,
      }).expect(400);
      expect(replay.body.error).toBe('invalid_grant');
      expect(await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE)).toBeNull();
    });

    it('rotates the refresh token, and cuts everything off on replay', async () => {
      const { body: first } = await obtainTokens();

      const { body: second } = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: first.refresh_token,
        client_id: clientId,
      }).expect(200);
      expect(second.refresh_token).not.toBe(first.refresh_token);
      expect(await tokens.verifyAccessToken(second.access_token, INTERNAL_RESOURCE)).not.toBeNull();

      const replay = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: first.refresh_token,
        client_id: clientId,
      }).expect(400);
      expect(replay.body.error).toBe('invalid_grant');

      // The thief and the legitimate client both lose access.
      expect(await tokens.verifyAccessToken(second.access_token, INTERNAL_RESOURCE)).toBeNull();
      await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: second.refresh_token,
        client_id: clientId,
      }).expect(400);
    });

    it('answers errors in the shape of the RFC', async () => {
      const json = await http
        .post('/api/oauth/token')
        .set('Content-Type', 'application/json')
        .send({ grant_type: 'authorization_code' })
        .expect(400);
      expect(json.body.error).toBe('invalid_request');

      const unknown = await tokenRequest({ grant_type: 'password', client_id: clientId }).expect(
        400,
      );
      expect(unknown.body.error).toBe('unsupported_grant_type');

      const noClient = await tokenRequest({
        grant_type: 'refresh_token',
        client_id: 'owc_x',
      }).expect(401);
      expect(noClient.body.error).toBe('invalid_client');
      expect(noClient.headers['cache-control']).toBe('no-store');
    });
  });

  // ── Revocation and withdrawal of rights ───────────────────────────────────

  describe('revocation', () => {
    it('by the client: revoking the refresh token cuts off the grant', async () => {
      const { body } = await obtainTokens();
      await http
        .post('/api/oauth/revoke')
        .type('form')
        .send({ token: body.refresh_token, client_id: clientId })
        .expect(200);
      expect(await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE)).toBeNull();
    });

    it('by the user, from the connected applications', async () => {
      const { body } = await obtainTokens();
      const listed = await http.get('/api/oauth/grants').set('Cookie', cookie).expect(200);
      const identity = await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE);
      const grant = listed.body.find((g: { id: string }) => g.id === identity?.grantId);
      expect(grant).toMatchObject({ tenantName: 'Main household' });

      await http.delete(`/api/oauth/grants/${grant.id}`).set('Cookie', cookie).expect(200);
      expect(await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE)).toBeNull();
    });

    it('a member removed from the household loses access immediately', async () => {
      const { body } = await obtainTokens({ tenantId: viewerTenant, scopes: ['wallet:read'] });
      expect(await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE)).not.toBeNull();

      await prisma.system.membership.delete({
        where: { tenantId_userId: { tenantId: viewerTenant, userId } },
      });
      try {
        expect(await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE)).toBeNull();
      } finally {
        await prisma.system.membership.create({
          data: { tenantId: viewerTenant, userId, role: 'VIEWER' },
        });
      }
    });

    it('a lowered role bounds the scopes without new consent', async () => {
      const { body } = await obtainTokens();
      await prisma.system.membership.update({
        where: { tenantId_userId: { tenantId: ownedTenant, userId } },
        data: { role: 'VIEWER' },
      });
      try {
        const identity = await tokens.verifyAccessToken(body.access_token, INTERNAL_RESOURCE);
        expect(identity?.scopes).toEqual(['wallet:read']);
      } finally {
        await prisma.system.membership.update({
          where: { tenantId_userId: { tenantId: ownedTenant, userId } },
          data: { role: 'OWNER' },
        });
      }
    });
  });

  // ── CIMD ──────────────────────────────────────────────────────────────────

  describe('client identified by its document (CIMD)', () => {
    it('reads the document and accepts the loopback on any port', async () => {
      clientIds.push(CIMD_ID);
      cimdDocuments.set(CIMD_ID, {
        client_id: CIMD_ID,
        client_name: 'Claude Code (test)',
        redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
        token_endpoint_auth_method: 'none',
      });

      const redirectUri = 'http://localhost:51234/callback';
      const { body } = await obtainTokens({ client: CIMD_ID, redirectUri });
      expect(body.access_token).toMatch(/^owa_/);

      const requestId = await startAuthorization({ client: CIMD_ID, redirectUri });
      const view = await http
        .get(`/api/oauth/requests/${requestId}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(view.body.client).toMatchObject({
        name: 'Claude Code (test)',
        verifiedIdentity: true,
      });
      expect(view.body.loopbackRedirect).toBe(true);
    });

    it('accepts the real claude.ai document, jwt-bearer grant included', async () => {
      // Copy of the document served by
      // https://claude.ai/oauth/mcp-oauth-client-metadata on 2026-10-02: wrongly
      // refused as long as an unknown grant was blocking.
      const claudeAi = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
      clientIds.push(claudeAi);
      cimdDocuments.set(claudeAi, {
        client_id: claudeAi,
        client_name: 'Claude',
        client_uri: 'https://claude.ai',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        grant_types: [
          'authorization_code',
          'refresh_token',
          'urn:ietf:params:oauth:grant-type:jwt-bearer',
        ],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      });

      const { body } = await obtainTokens({
        client: claudeAi,
        redirectUri: 'https://claude.ai/api/mcp/auth_callback',
        resource: PUBLIC_RESOURCE,
      });
      expect(body.refresh_token).toMatch(/^owr_/);

      const jwt = await tokenRequest({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        client_id: claudeAi,
      }).expect(400);
      expect(jwt.body.error).toBe('unsupported_grant_type');
    });

    it('refuses a client without an authorization code grant', async () => {
      const { body } = await http
        .post('/api/oauth/register')
        .set('Content-Type', 'application/json')
        .send({ redirect_uris: [CLIENT_CALLBACK], grant_types: ['client_credentials'] })
        .expect(400);
      expect(body.error).toBe('invalid_client_metadata');
    });

    it('refuses a document that does not carry its own identifier', async () => {
      const other = 'https://impostor.example.test/client.json';
      cimdDocuments.set(other, { client_id: CIMD_ID, redirect_uris: [CLIENT_CALLBACK] });
      await http
        .get('/api/oauth/authorize')
        .query({ client_id: other, redirect_uri: CLIENT_CALLBACK })
        .expect(400);
    });
  });
});
