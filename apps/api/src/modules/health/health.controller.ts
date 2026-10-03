import { Controller } from '@nestjs/common';
import { contract, type DependencyReport } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import { Public } from '../../shared/auth/public.decorator.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { RedisService } from '../../shared/redis/redis.service.js';

/** Beyond this, the dependency is considered lost rather than slow. */
const PROBE_TIMEOUT_MS = 2_000;

async function probe(check: () => Promise<unknown>): Promise<DependencyReport> {
  const startedAt = performance.now();
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('timed out')), PROBE_TIMEOUT_MS),
      ),
    ]);
    return { status: 'up', latencyMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - startedAt),
      message: error instanceof Error ? error.message : 'unknown failure',
    };
  }
}

@Public()
@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Implement(contract.health.check)
  check() {
    return implement(contract.health.check).handler(async () => {
      const [database, redis] = await Promise.all([
        probe(() => this.prisma.ping()),
        probe(() => this.redis.ping()),
      ]);

      const degraded = database.status === 'down' || redis.status === 'down';

      return {
        status: degraded ? ('degraded' as const) : ('ok' as const),
        version: process.env.npm_package_version ?? '0.0.0',
        uptimeSeconds: Math.floor(process.uptime()),
        checks: { database, redis },
      };
    });
  }
}
