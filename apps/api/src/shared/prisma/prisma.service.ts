import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import {
  createPrismaClient,
  type PrismaClient,
  type ScopedPrismaClient,
  withAudit,
  withTenantScope,
} from '@open-wallet/db';
import { SERVER_ENV } from '../config/env.module.js';
import { RequestContextStorage } from '../context/request-context.js';

/**
 * Access to PostgreSQL, through two deliberately distinct clients.
 *
 * `client` is scoped: it injects the household of the current request and refuses to
 * run outside a context. It is the one all business code uses.
 *
 * `system` is not. It serves the rare operations that are legitimately global —
 * provisioning at first sign-in, migrations, background jobs — and its name is visible
 * enough for misuse to stand out in review.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  readonly system: PrismaClient;
  readonly client: ScopedPrismaClient;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.system = createPrismaClient({
      connectionString: env.DATABASE_URL,
      logQueries: env.NODE_ENV === 'development' && env.LOG_LEVEL === 'trace',
    });

    // Scoping first, audit second: the audit log therefore only observes operations
    // already attached to a household.
    const scoped = withTenantScope(this.system, () => RequestContextStorage.get()?.tenantId);

    this.client = withAudit(scoped, {
      base: this.system,
      resolve: () => RequestContextStorage.get(),
      onError: (error) =>
        this.logger.warn(
          `Audit log not written: ${error instanceof Error ? error.message : String(error)}`,
        ),
    });
  }

  async onModuleInit(): Promise<void> {
    await this.system.$connect();
    this.logger.log('PostgreSQL connection established');
  }

  async onModuleDestroy(): Promise<void> {
    await this.system.$disconnect();
  }

  /**
   * Household of the current request.
   *
   * Prisma types require `tenantId` on creations: it is therefore written explicitly,
   * and the extension checks that it matches the context. A cross-household write is
   * refused, never silently stored elsewhere.
   */
  get tenantId(): string {
    return RequestContextStorage.requireTenantId();
  }

  /** Availability probe, without revealing the connection string. */
  async ping(): Promise<void> {
    await this.system.$queryRaw`SELECT 1`;
  }
}
