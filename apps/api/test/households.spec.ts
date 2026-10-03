import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PasswordService } from '../src/shared/auth/password.service.js';
import { SERVER_ENV } from '../src/shared/config/env.module.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';
import { RedisService } from '../src/shared/redis/redis.service.js';

/**
 * Multiple households: creating them, switching to them, and the rights that go with
 * it.
 *
 * Everything goes through real HTTP rather than the services: what is checked here is
 * precisely what the guard does — the required role, membership re-read on every
 * request — and none of it exists when calling a service directly. PostgreSQL and Redis
 * are enough (`pnpm infra:up`).
 */
describe('Multiple households', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;

  const suffix = randomUUID().slice(0, 8);
  const password = `correct-horse-${suffix}`;

  const ownerId = randomUUID();
  const viewerId = randomUUID();
  const strangerId = randomUUID();
  const ownerEmail = `owner-${suffix}@open-wallet.local`;
  const viewerEmail = `viewer-${suffix}@open-wallet.local`;

  /** Starting household, and a third party's household nobody else belongs to. */
  const homeId = randomUUID();
  const foreignId = randomUUID();
  /** Households created by the tests, to clean up at the end. */
  const created: string[] = [];

  let ownerCookie: string[];
  let viewerCookie: string[];

  const server = () => app.getHttpServer();

  const login = async (email: string): Promise<string[]> => {
    const response = await request(server())
      .post('/api/auth/session')
      .send({ email, password })
      .expect(200);

    return response.headers['set-cookie'] as unknown as string[];
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    app.setGlobalPrefix('api');
    app.use(cookieParser(app.get<{ SESSION_SECRET?: string }>(SERVER_ENV).SESSION_SECRET));
    await app.init();

    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    const hash = await app.get(PasswordService).hash(password);

    await prisma.system.tenant.createMany({
      data: [
        { id: homeId, name: 'Starting household', slug: `home-${suffix}` },
        { id: foreignId, name: 'Neighbouring household', slug: `foreign-${suffix}` },
      ],
    });

    await prisma.system.user.createMany({
      data: [
        { id: ownerId, email: ownerEmail, passwordHash: hash, passwordUpdatedAt: new Date() },
        { id: viewerId, email: viewerEmail, passwordHash: hash, passwordUpdatedAt: new Date() },
        { id: strangerId, email: `stranger-${suffix}@open-wallet.local`, passwordHash: hash },
      ],
    });

    await prisma.system.membership.createMany({
      data: [
        { tenantId: homeId, userId: ownerId, role: 'OWNER' },
        { tenantId: homeId, userId: viewerId, role: 'VIEWER' },
        { tenantId: foreignId, userId: strangerId, role: 'OWNER' },
      ],
    });

    ownerCookie = await login(ownerEmail);
    viewerCookie = await login(viewerEmail);
  }, 30_000);

  afterAll(async () => {
    if (prisma) {
      const ids = [homeId, foreignId, ...created];
      // Deleting the household cascades to its memberships, accounts and audit log.
      await prisma.system.tenant.deleteMany({ where: { id: { in: ids } } });
      await prisma.system.user.deleteMany({
        where: { id: { in: [ownerId, viewerId, strangerId] } },
      });
    }
    if (redis) {
      const keys = await redis.client.keys('login-fail:*');
      if (keys.length > 0) {
        await redis.client.del(...keys);
      }
    }
    await app?.close();
  });

  describe('POST /api/households', () => {
    it('creates the household, makes the user its owner and switches the session to it', async () => {
      const response = await request(server())
        .post('/api/households')
        .set('Cookie', ownerCookie)
        .send({ name: 'Holiday home' })
        .expect(201);

      const active = response.body.activeTenantId as string;
      created.push(active);

      expect(active).not.toBe(homeId);
      expect(response.body.tenants).toContainEqual(
        expect.objectContaining({ id: active, name: 'Holiday home', role: 'OWNER' }),
      );

      // A new household without a chart of accounts could not record any expense.
      const accounts = await prisma.system.account.count({ where: { tenantId: active } });
      expect(accounts).toBeGreaterThan(0);

      // The switch holds for the following requests, not just the response.
      const me = await request(server()).get('/api/auth/me').set('Cookie', ownerCookie).expect(200);
      expect(me.body.activeTenantId).toBe(active);
    });

    it('derives a distinct slug for two households with the same name', async () => {
      const response = await request(server())
        .post('/api/households')
        .set('Cookie', ownerCookie)
        .send({ name: 'Holiday home' })
        .expect(201);

      const active = response.body.activeTenantId as string;
      created.push(active);

      const slugs = await prisma.system.tenant.findMany({
        where: { id: { in: created } },
        select: { slug: true },
      });

      expect(new Set(slugs.map((row) => row.slug)).size).toBe(slugs.length);
    });
  });

  describe('POST /api/households/switch', () => {
    it('refuses a household one does not belong to', async () => {
      const response = await request(server())
        .post('/api/households/switch')
        .set('Cookie', ownerCookie)
        .send({ tenantId: foreignId })
        .expect(403);

      expect(response.body.code).toBe('FORBIDDEN');
    });

    it('returns to the starting household, and the data follows', async () => {
      await request(server())
        .post('/api/households/switch')
        .set('Cookie', ownerCookie)
        .send({ tenantId: homeId })
        .expect(200);

      const accounts = await request(server())
        .get('/api/accounts')
        .set('Cookie', ownerCookie)
        .expect(200);

      // The starting household never received a chart of accounts: the list must be
      // empty, which the household created above would not give.
      expect(accounts.body).toEqual([]);
    });
  });

  describe('Roles', () => {
    it('lets a read-only account read', async () => {
      await request(server()).get('/api/accounts').set('Cookie', viewerCookie).expect(200);
    });

    it('refuses it any write, before even validating the body', async () => {
      const response = await request(server())
        .post('/api/accounts')
        .set('Cookie', viewerCookie)
        .send({})
        .expect(403);

      expect(response.body.code).toBe('FORBIDDEN');
    });

    it('reserves member management to the owner', async () => {
      await request(server())
        .post('/api/settings/members')
        .set('Cookie', viewerCookie)
        .send({ email: ownerEmail })
        .expect(403);
    });

    it('lets the owner change a role, and the member write afterwards', async () => {
      const members = await request(server())
        .get('/api/settings/members')
        .set('Cookie', ownerCookie)
        .expect(200);

      const viewer = (members.body as { id: string; userId: string }[]).find(
        (member) => member.userId === viewerId,
      );

      await request(server())
        .patch(`/api/settings/members/${viewer?.id}`)
        .set('Cookie', ownerCookie)
        .send({ role: 'MEMBER' })
        .expect(200);

      // The role is re-read on every request: the change holds without signing in
      // again. 400 and not 403: the empty body is now the only complaint, the request
      // having passed the guard.
      await request(server())
        .post('/api/accounts')
        .set('Cookie', viewerCookie)
        .send({})
        .expect(400);
    });
  });

  describe('Membership withdrawn', () => {
    it('closes the session on the very next request', async () => {
      const members = await request(server())
        .get('/api/settings/members')
        .set('Cookie', ownerCookie)
        .expect(200);

      const viewer = (members.body as { id: string; userId: string }[]).find(
        (member) => member.userId === viewerId,
      );

      await request(server())
        .delete(`/api/settings/members/${viewer?.id}`)
        .set('Cookie', ownerCookie)
        .expect(200);

      const response = await request(server())
        .get('/api/auth/me')
        .set('Cookie', viewerCookie)
        .expect(401);

      expect(response.body.code).toBe('UNAUTHORIZED');
    });

    it('prevents the last owner from removing themselves', async () => {
      const members = await request(server())
        .get('/api/settings/members')
        .set('Cookie', ownerCookie)
        .expect(200);

      const self = (members.body as { id: string; userId: string }[]).find(
        (member) => member.userId === ownerId,
      );

      await request(server())
        .delete(`/api/settings/members/${self?.id}`)
        .set('Cookie', ownerCookie)
        .expect(409);
    });
  });

  describe('POST /api/households/leave', () => {
    it('refuses to leave an account without any household', async () => {
      const alone = await login(`stranger-${suffix}@open-wallet.local`);

      const response = await request(server())
        .post('/api/households/leave')
        .set('Cookie', alone)
        .send({ tenantId: foreignId })
        .expect(409);

      expect(response.body.code).toBe('CONFLICT');
    });

    it('holds back the last owner of the household', async () => {
      const response = await request(server())
        .post('/api/households/leave')
        .set('Cookie', ownerCookie)
        .send({ tenantId: homeId })
        .expect(409);

      expect(response.body.code).toBe('CONFLICT');
    });

    it('leaves the active household once the succession is secured', async () => {
      // The account removed above comes back, as an owner this time: that is what
      // unlocks the departure, and it also checks that an existing account can be
      // attached.
      await request(server())
        .post('/api/settings/members')
        .set('Cookie', ownerCookie)
        .send({ email: viewerEmail, role: 'OWNER' })
        .expect(201);

      const response = await request(server())
        .post('/api/households/leave')
        .set('Cookie', ownerCookie)
        .send({ tenantId: homeId })
        .expect(200);

      expect(response.body.activeTenantId).not.toBe(homeId);
      expect(response.body.tenants).not.toContainEqual(expect.objectContaining({ id: homeId }));
    });
  });
});
