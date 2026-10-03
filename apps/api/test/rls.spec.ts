import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

/**
 * Row Level Security — the second layer of isolation.
 *
 * PostgreSQL exempts the owner of the tables from its own policies: the application,
 * which is the owner, is therefore not constrained. What these tests check is the
 * behaviour for any OTHER role — operations console, import script, future reporting
 * role.
 *
 * `SET LOCAL ROLE` is transactional: it resets at commit and therefore cannot leak to
 * another request borrowing the same connection.
 */
describe('Row Level Security', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const suffix = tenantA.slice(0, 8);
  const probe = `probe_${suffix}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    await app.init();
    prisma = app.get(PrismaService);

    await prisma.system.tenant.create({
      data: { id: tenantA, name: 'A', slug: `rls-a-${suffix}` },
    });
    await prisma.system.tenant.create({
      data: { id: tenantB, name: 'B', slug: `rls-b-${suffix}` },
    });

    for (const [tenantId, label] of [
      [tenantA, 'a'],
      [tenantB, 'b'],
    ] as const) {
      await prisma.system.account.create({
        data: {
          tenantId,
          kind: 'ASSET',
          name: `checking ${label.toUpperCase()}`,
          slug: `asset.rls-${label}-${suffix}`,
          path: `asset/rls-${label}-${suffix}`,
        },
      });
    }

    await prisma.system.$executeRawUnsafe(`CREATE ROLE "${probe}"`);
    await prisma.system.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${probe}"`);
    await prisma.system.$executeRawUnsafe(
      `GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA public TO "${probe}"`,
    );
  }, 60_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.system.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
      await prisma.system.$executeRawUnsafe(
        `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "${probe}"`,
      );
      await prisma.system.$executeRawUnsafe(`REVOKE USAGE ON SCHEMA public FROM "${probe}"`);
      await prisma.system.$executeRawUnsafe(`DROP ROLE IF EXISTS "${probe}"`);
    }
    await app?.close();
  });

  /** Runs a read under the probe role, with or without a declared household. */
  const asProbe = <T>(tenantId: string | null, query: string): Promise<T> =>
    prisma.system.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE "${probe}"`);
      await tx.$executeRawUnsafe(`SET LOCAL app.tenant_id = '${tenantId ?? ''}'`);
      return (await tx.$queryRawUnsafe(query)) as T;
    });

  it('the application, owner of the tables, is not constrained', async () => {
    const visible = await prisma.system.account.count({
      where: { tenantId: { in: [tenantA, tenantB] } },
    });

    expect(visible).toBe(2);
  });

  it('a role without a declared household sees no row', async () => {
    const rows = await asProbe<{ n: bigint }[]>(null, 'SELECT count(*) AS n FROM accounts');

    // Zero rows, and not an error: a query that forgets its scope reveals itself
    // through an empty result rather than a silent leak.
    expect(Number(rows[0]?.n)).toBe(0);
  });

  it('a role only sees the declared household', async () => {
    const rows = await asProbe<{ name: string }[]>(
      tenantA,
      `SELECT name FROM accounts WHERE slug LIKE 'asset.rls-%-${suffix}' ORDER BY name`,
    );

    expect(rows.map((row) => row.name)).toEqual(['checking A']);
  });

  it('refuses to write to a household other than the declared one', async () => {
    const intrusion = prisma.system.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE "${probe}"`);
      await tx.$executeRawUnsafe(`SET LOCAL app.tenant_id = '${tenantA}'`);
      await tx.$executeRawUnsafe(`
        INSERT INTO accounts (id, "tenantId", kind, name, slug, path, "updatedAt")
        VALUES (gen_random_uuid(), '${tenantB}', 'ASSET', 'Intrusion',
                'asset.intrusion-${suffix}', 'asset/intrusion-${suffix}', now())
      `);
    });

    await expect(intrusion).rejects.toThrow(/row-level security/i);
  });
});
