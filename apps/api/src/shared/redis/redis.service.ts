import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import Redis from 'ioredis';
import { SERVER_ENV } from '../config/env.module.js';

/**
 * Redis — opaque sessions (auth) and BullMQ queues (ingestion, analytics).
 *
 * `lazyConnect` is deliberate: starting the API must not depend on Redis being
 * available. The /api/health probe will tell if it is down, not a crash at boot.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.client = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      enableOfflineQueue: false,
    });

    this.client.on('error', (error: Error) => {
      this.logger.warn(`Redis unavailable: ${error.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.client.disconnect();
  }

  async ping(): Promise<void> {
    if (this.client.status === 'end' || this.client.status === 'wait') {
      await this.client.connect();
    }
    await this.client.ping();
  }
}
