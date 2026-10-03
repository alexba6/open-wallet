import { config } from 'dotenv';
import { createPrismaClient } from '../src/client.js';
import { rebuildSnapshots } from '../src/snapshots/rebuild.js';

config({ path: ['../../.env', '.env'], quiet: true });

/**
 * Rebuilds the balance snapshots from the ledger.
 *
 *    pnpm --filter @open-wallet/db snapshots:rebuild
 *    pnpm --filter @open-wallet/db snapshots:rebuild -- --tenant home
 *    pnpm --filter @open-wallet/db snapshots:rebuild -- --from 2026-01-01
 *
 * The API already does this after each write to the ledger — this command is for
 * operations: after a restore, a purge, or to check that the cache rebuilds
 * identically.
 */
function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is missing — copy .env.example to .env');
  }

  const prisma = createPrismaClient({ connectionString });

  try {
    const slug = flag('tenant');
    const tenants = slug
      ? [await prisma.tenant.findUnique({ where: { slug } })]
      : await prisma.tenant.findMany({ orderBy: { createdAt: 'asc' } });

    const found = tenants.filter((tenant): tenant is NonNullable<typeof tenant> => tenant !== null);

    if (found.length === 0) {
      throw new Error(slug ? `No household "${slug}".` : 'No household in the database.');
    }

    for (const tenant of found) {
      const started = Date.now();
      const result = await rebuildSnapshots(prisma, { tenantId: tenant.id, from: flag('from') });
      const ms = Date.now() - started;
      console.info(
        `${tenant.slug.padEnd(20)} ${result.from} → ${result.to}  ` +
          `${result.accounts} account(s), ${result.days} day(s)  (${ms} ms)`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
