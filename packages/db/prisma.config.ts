import { config } from 'dotenv';
import { defineConfig, env } from 'prisma/config';

// A single .env, at the monorepo root. pnpm scripts and Turborepo always run from the
// package folder, hence the relative path; a local `.env` remains accepted as a
// fallback.
config({ path: ['../../.env', '.env'], quiet: true });

/**
 * Prisma 7 configuration.
 *
 * The connection URL is only used here by Migrate (migrate dev/deploy, studio, seed).
 * The application client receives it through its driver adapter — see src/client.ts.
 * Two distinct paths, deliberately: migrations run outside the application container.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
    // Throwaway database where `migrate diff --from-migrations` replays the history:
    // that is what allows detecting drift between schema and migrations. Read directly
    // rather than through `env()`, which throws when the variable is missing — yet
    // `generate`, `deploy` and the seed have no need for it.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
