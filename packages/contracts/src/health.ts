import { oc } from '@orpc/contract';
import { z } from 'zod';

export const DependencyStatus = z.enum(['up', 'down']);

export const DependencyReport = z.object({
  status: DependencyStatus,
  /** Latency of the probe, in milliseconds. */
  latencyMs: z.number().int().nonnegative().optional(),
  /** Error message, never the connection string. */
  message: z.string().optional(),
});

export const HealthReport = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  uptimeSeconds: z.number().int().nonnegative(),
  checks: z.object({
    database: DependencyReport,
    redis: DependencyReport,
  }),
});

export type HealthReport = z.infer<typeof HealthReport>;
export type DependencyReport = z.infer<typeof DependencyReport>;

/**
 * Health probe — consumed by the reverse proxy, the Docker healthcheck and monitoring.
 *
 * Always returns 200 with a detailed body: a load balancer wants a code, a human wants
 * to know *which* dependency is down. The `status` field switches to `degraded` as soon
 * as a probe fails.
 */
export const healthContract = {
  check: oc
    .route({
      method: 'GET',
      path: '/health',
      summary: 'State of the dependencies (database, cache)',
      tags: ['health'],
    })
    .output(HealthReport),
};
