import { Global, Module } from '@nestjs/common';
import { parseServerEnv, type ServerEnv } from '@open-wallet/config';
import { config } from 'dotenv';

// A single .env, at the monorepo root. In production, variables come from the
// orchestrator and this loading simply finds nothing to load.
config({ path: ['../../.env', '.env'], quiet: true });

/** Injection token of the validated environment. */
export const SERVER_ENV = Symbol('SERVER_ENV');

/**
 * Validates the environment once, when the root module starts.
 *
 * Intended consequence: no more `process.env` anywhere else in apps/api. A missing
 * variable fails the boot with the full list of culprits, instead of producing an
 * `undefined` that surfaces three screens later.
 */
@Global()
@Module({
  providers: [
    {
      provide: SERVER_ENV,
      useFactory: (): ServerEnv => parseServerEnv(),
    },
  ],
  exports: [SERVER_ENV],
})
export class EnvModule {}
