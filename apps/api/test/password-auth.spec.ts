import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { CredentialsService } from '../src/shared/auth/credentials.service.js';
import { PasswordService } from '../src/shared/auth/password.service.js';
import { SERVER_ENV } from '../src/shared/config/env.module.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';
import { RedisService } from '../src/shared/redis/redis.service.js';

/**
 * Local sign-in, end to end.
 *
 * Nothing here depends on an external service: that is precisely what makes this
 * authentication method useful, and it would be a shame for its tests to need an
 * identity provider. Only PostgreSQL and Redis are required (`pnpm infra:up`).
 */
describe('Password sign-in', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let credentials: CredentialsService;
  let redis: RedisService;

  /**
   * Failure counters live for an hour in Redis, and those of the IP address are shared
   * by the whole suite: without this reset, two runs close together would exhaust the
   * quota and fail tests that have nothing to do with rate limiting.
   */
  const resetThrottle = async () => {
    // `lazyConnect`: the connection only opens on first use, and `ping` is the only
    // point that knows how to establish it.
    await redis.ping();

    const keys = await redis.client.keys('login-fail:*');
    if (keys.length > 0) {
      await redis.client.del(...keys);
    }
  };

  const suffix = randomUUID().slice(0, 8);
  const email = `test-${suffix}@open-wallet.local`;
  const password = `correct-horse-${suffix}`;
  const tenantId = randomUUID();
  const userId = randomUUID();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    app.setGlobalPrefix('api');

    // The session cookie is signed: without cookie-parser, `signedCookies` is empty and
    // every session would seem missing.
    app.use(cookieParser(app.get<{ SESSION_SECRET?: string }>(SERVER_ENV).SESSION_SECRET));
    await app.init();

    prisma = app.get(PrismaService);
    credentials = app.get(CredentialsService);
    redis = app.get(RedisService);

    await resetThrottle();

    await prisma.system.tenant.create({
      data: { id: tenantId, name: 'Test household', slug: `pwd-${suffix}` },
    });
    await prisma.system.user.create({
      data: {
        id: userId,
        email,
        displayName: 'Test account',
        passwordHash: await app.get(PasswordService).hash(password),
        passwordUpdatedAt: new Date(),
      },
    });
    await prisma.system.membership.create({ data: { tenantId, userId, role: 'OWNER' } });
  }, 30_000);

  /**
   * Cleanup as a group, and not at the end of each test: a test failing midway would
   * otherwise leave its rows behind, and the next suite would stumble on an address
   * already taken.
   */
  afterAll(async () => {
    if (redis) {
      await resetThrottle();
    }
    if (prisma) {
      const users = await prisma.system.user.findMany({
        where: { email: { endsWith: `-${suffix}@open-wallet.local` } },
        select: { id: true },
      });
      const ids = [userId, ...users.map((user) => user.id)];

      await prisma.system.auditLog.deleteMany({ where: { tenantId } });
      await prisma.system.membership.deleteMany({ where: { userId: { in: ids } } });
      await prisma.system.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.system.tenant.deleteMany({ where: { id: tenantId } });
    }
    await app?.close();
  });

  const login = (body: Record<string, unknown>) =>
    request(app.getHttpServer()).post('/api/auth/session').send(body);

  describe('POST /api/auth/session', () => {
    it('opens a session and sets a signed cookie', async () => {
      const response = await login({ email, password }).expect(200);

      expect(response.body).toMatchObject({
        email,
        activeTenantId: tenantId,
        authMethod: 'PASSWORD',
        hasPassword: true,
        hasOidc: false,
      });

      const cookie = (response.headers['set-cookie'] as unknown as string[])?.[0] ?? '';
      expect(cookie).toContain('sid=');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
      // Signed: the value of an `s:<id>.<signature>` cookie starts with `s%3A`.
      expect(cookie).toContain('sid=s%3A');
    });

    it('accepts an address typed in uppercase', async () => {
      await login({ email: email.toUpperCase(), password }).expect(200);
    });

    it('refuses a wrong password without saying which of the two is at fault', async () => {
      const response = await login({ email, password: 'not-the-right-one' }).expect(401);

      expect(response.body.code).toBe('UNAUTHORIZED');
      expect(response.body.message).not.toMatch(/password is incorrect|incorrect password$/i);
      expect(response.headers['set-cookie']).toBeUndefined();
    });

    it('answers the same thing for an unknown address', async () => {
      const unknown = await login({
        email: `unknown-${suffix}@open-wallet.local`,
        password,
      }).expect(401);

      const wrong = await login({ email, password: 'still-not-the-right-one' }).expect(401);

      // A difference in the message would be enough to enumerate existing accounts.
      expect(unknown.body.message).toBe(wrong.body.message);
    });

    it('the opened session gives access to /api/auth/me', async () => {
      const opened = await login({ email, password }).expect(200);
      const cookie = opened.headers['set-cookie'] as unknown as string[];

      const me = await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', cookie)
        .expect(200);

      expect(me.body.id).toBe(userId);
      expect(me.body.authMethod).toBe('PASSWORD');
    });

    it('logs the sign-in in the household audit log', async () => {
      await login({ email, password }).expect(200);

      const entry = await prisma.system.auditLog.findFirst({
        where: { tenantId, actorUserId: userId, action: 'LOGIN' },
        orderBy: { createdAt: 'desc' },
      });

      expect(entry).not.toBeNull();
      expect(entry?.entityType).toBe('Session');
    });
  });

  describe('Password policy', () => {
    it('refuses a password that is too short', async () => {
      await expect(credentials.resetPassword(userId, 'short')).rejects.toThrow(/12 characters/);
    });

    it('refuses a password that contains the email name', async () => {
      await expect(credentials.resetPassword(userId, `test-${suffix}-even-longer`)).rejects.toThrow(
        /email name/,
      );
    });

    it('refuses a password that is too repetitive', async () => {
      await expect(credentials.resetPassword(userId, 'aaaaaaaaaaaaaaaa')).rejects.toThrow(
        /repetitive/,
      );
    });
  });

  describe('PUT /api/auth/password', () => {
    it('requires the current password', async () => {
      const opened = await login({ email, password }).expect(200);

      const response = await request(app.getHttpServer())
        .put('/api/auth/password')
        .set('Cookie', opened.headers['set-cookie'] as unknown as string[])
        .send({ currentPassword: 'wrong', newPassword: `new-phrase-${suffix}` })
        .expect(401);

      expect(response.body.code).toBe('UNAUTHORIZED');
    });

    it('changes the password, closes other sessions, keeps its own', async () => {
      const other = await login({ email, password }).expect(200);
      const current = await login({ email, password }).expect(200);

      const next = `new-secret-phrase-${suffix}`;

      await request(app.getHttpServer())
        .put('/api/auth/password')
        .set('Cookie', current.headers['set-cookie'] as unknown as string[])
        .send({ currentPassword: password, newPassword: next })
        .expect(200);

      // The session that made the change keeps working…
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', current.headers['set-cookie'] as unknown as string[])
        .expect(200);

      // …the others do not: that is the whole point.
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Cookie', other.headers['set-cookie'] as unknown as string[])
        .expect(401);

      await login({ email, password: next }).expect(200);
      await login({ email, password }).expect(401);

      // Restored for any tests that follow.
      await credentials.resetPassword(userId, password);
    });
  });

  describe('Coexistence of both methods', () => {
    it('an account coming from SSO can give itself a password and keep its OIDC identity', async () => {
      const ssoEmail = `sso-${suffix}@open-wallet.local`;
      const ssoUserId = randomUUID();

      await prisma.system.user.create({
        data: { id: ssoUserId, email: ssoEmail, oidcSub: `sub-de-test-${suffix}` },
      });
      await prisma.system.membership.create({
        data: { tenantId, userId: ssoUserId, role: 'MEMBER' },
      });

      const secret = `courgette-flannel-marmot-${suffix}`;
      await credentials.resetPassword(ssoUserId, secret);

      const response = await login({ email: ssoEmail, password: secret }).expect(200);

      // Both methods do live on the same row: that is what allows signing in even if
      // the identity provider is unavailable.
      expect(response.body).toMatchObject({
        authMethod: 'PASSWORD',
        hasPassword: true,
        hasOidc: true,
      });
    });

    it('refuses in the database an account without any sign-in method', async () => {
      // The `users_has_credential` constraint: without it, an unfortunate UPDATE would
      // produce an account nobody can open anymore.
      await expect(
        prisma.system.user.create({ data: { email: `orphan-${suffix}@open-wallet.local` } }),
      ).rejects.toThrow(/users_has_credential/);
    });
  });

  describe('Attempt limiting', () => {
    it('blocks after five failures on the same account', async () => {
      // The previous tests have already used some quota on this IP; only the
      // per-account counter is measured here.
      await resetThrottle();
      const target = `throttle-${suffix}@open-wallet.local`;

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await login({ email: target, password: 'this-one-is-still-wrong' }).expect(401);
      }

      const blocked = await login({ email: target, password: 'this-one-is-still-wrong' }).expect(
        429,
      );
      expect(blocked.body.code).toBe('TOO_MANY_REQUESTS');
    });
  });
});
