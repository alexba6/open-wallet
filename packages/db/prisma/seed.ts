import { config } from 'dotenv';
import { createPrismaClient } from '../src/client.js';
import { seedChartOfAccounts } from '../src/seed/seed-chart.js';

config({ path: ['../../.env', '.env'], quiet: true });

/**
 * Installs the default chart of accounts on every existing household.
 *
 * Idempotent: a household that already has categories keeps its own, only missing system
 * accounts are added. It can therefore be run again without a second thought, which is
 * exactly what is expected of a seed.
 */
async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is missing — copy .env.example to .env');
  }

  const prisma = createPrismaClient({ connectionString });

  try {
    const tenants = await prisma.tenant.findMany({ select: { id: true, slug: true } });

    if (tenants.length === 0) {
      console.info('No household in the database: nothing to seed. Sign in once first.');
      return;
    }

    for (const tenant of tenants) {
      const { created, skipped, recolored } = await seedChartOfAccounts(prisma, tenant.id);
      const tint = recolored > 0 ? `, ${recolored} recoloured` : '';
      console.info(
        `Household "${tenant.slug}": ${created} account(s) created, ${skipped} already there${tint}.`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
