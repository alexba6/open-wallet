import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { OidcService } from '../src/shared/auth/oidc.service.js';
import { SessionService } from '../src/shared/auth/session.service.js';

/**
 * Contract and integration tests of the session.
 *
 * They require reachable infrastructure (`pnpm infra:up`) but no identity provider:
 * what is checked here is the behaviour of our session layer.
 */
describe('Session', () => {
  let app: INestApplication;
  let sessions: SessionService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    app.setGlobalPrefix('api');
    sessions = app.get(SessionService);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  describe('GET /api/auth/me', () => {
    it('refuses a visitor without a cookie, with the contract code', async () => {
      const response = await request(app.getHttpServer()).get('/api/auth/me').expect(401);

      // The typed client relies on `code`, not on the HTTP status: that is what lets it
      // tell "not signed in" from a server failure.
      expect(response.body.code).toBe('UNAUTHORIZED');
    });

    it('refuses a made-up session identifier', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', 'sid=s%3Amade-up.bogus-signature')
        .expect(401);

      expect(response.body.code).toBe('UNAUTHORIZED');
    });

    it('leaves the health probe public', async () => {
      await request(app.getHttpServer()).get('/api/health').expect(200);
    });
  });

  describe('GET /api/auth/oidc/login', () => {
    /**
     * SSO is optional: without a configured provider, the route must say it has nothing
     * to offer rather than fail obscurely. Either behaviour is therefore tested
     * depending on the environment, without ever relying on an external service for the
     * suite to pass.
     */
    it('redirects to the provider, or announces its absence', async () => {
      const configured = app.get(OidcService).isConfigured;

      const response = await request(app.getHttpServer())
        .get('/api/auth/oidc/login?next=/transactions')
        .expect(configured ? 302 : 503);

      if (!configured) {
        expect(response.text).toContain('/login');
        return;
      }

      const location = new URL(response.headers.location as string);
      expect(location.searchParams.get('response_type')).toBe('code');
      expect(location.searchParams.get('code_challenge_method')).toBe('S256');
      expect(location.searchParams.get('scope')).toContain('openid');
      // PKCE: the verifier must never leave the server.
      expect(response.headers.location).not.toContain('code_verifier');
    });
  });

  describe('GET /api/auth/providers', () => {
    it('publicly announces the available methods', async () => {
      const response = await request(app.getHttpServer()).get('/api/auth/providers').expect(200);

      expect(response.body).toMatchObject({
        password: expect.any(Boolean),
        oidc: app.get(OidcService).isConfigured,
      });
    });
  });

  describe('SessionService', () => {
    it('creates, re-reads and destroys a session', async () => {
      const sessionId = await sessions.create({
        userId: '00000000-0000-4000-8000-000000000001',
        tenantId: '00000000-0000-4000-8000-000000000002',
        authMethod: 'OIDC',
        oidcSub: 'sub-de-test',
        idToken: 'test-token',
      });

      const found = await sessions.get(sessionId);
      expect(found?.userId).toBe('00000000-0000-4000-8000-000000000001');

      await sessions.destroy(sessionId);
      expect(await sessions.get(sessionId)).toBeNull();
    });

    it('does not let a sign-in `state` be replayed', async () => {
      await sessions.startLoginFlow('state-de-test', {
        codeVerifier: 'verifier',
        nonce: 'nonce',
        next: '/',
      });

      expect(await sessions.consumeLoginFlow('state-de-test')).not.toBeNull();
      // Second read: this is the protection against replaying the callback.
      expect(await sessions.consumeLoginFlow('state-de-test')).toBeNull();
    });
  });
});
