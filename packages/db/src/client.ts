import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client.js';

export interface PrismaClientOptions {
  connectionString: string;
  /** Traces every SQL query. Expensive: for development only. */
  logQueries?: boolean;
  /** Pool size on the driver side. Align with PostgreSQL's max_connections. */
  maxConnections?: number;
}

/**
 * Builds the Prisma client.
 *
 * Prisma 7 requires a driver adapter — no more implicit `new PrismaClient()` reading
 * DATABASE_URL on its own. That is good news here: the connection string arrives by
 * injection, so integration tests can point to a throwaway container without a global
 * environment variable.
 */
export function createPrismaClient(options: PrismaClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
  });

  return new PrismaClient({
    adapter,
    log: options.logQueries ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}

export { Prisma, PrismaClient };
