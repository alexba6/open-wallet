import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

/**
 * Two counters, two distinct threats.
 *
 * Per account: someone is hammering a known address. The threshold is low, the window
 * short — a user who gets it wrong five times waits a quarter of an hour, not the end
 * of the world.
 *
 * Per IP address: someone tries one password on a thousand accounts ("password
 * spraying"). The per-account counter would see nothing. The threshold is therefore
 * higher but the window longer.
 */
interface ThrottleRule {
  key: string;
  limit: number;
  windowSeconds: number;
}

const RULES: Record<'account' | 'address', ThrottleRule> = {
  account: { key: 'login-fail:acct:', limit: 5, windowSeconds: 900 },
  address: { key: 'login-fail:addr:', limit: 30, windowSeconds: 3600 },
};

export class TooManyAttemptsError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(
      `Too many sign-in attempts. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
    );
    this.name = 'TooManyAttemptsError';
  }
}

/**
 * The address is only used for counting: there is no need to read it back in clear
 * text.
 */
function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('base64url').slice(0, 24);
}

@Injectable()
export class LoginThrottleService {
  private readonly logger = new Logger(LoginThrottleService.name);

  constructor(private readonly redis: RedisService) {}

  /**
   * Throws if one of the two counters has exceeded its threshold.
   *
   * Redis being unavailable must not lock everyone out: it is logged and let through.
   * The consequence — brute force possible during a Redis outage — is less serious than
   * an unreachable application, and the outage itself shows on /api/health.
   */
  async assertAllowed(email: string, ip: string | null): Promise<void> {
    const keys = this.keysFor(email, ip);

    try {
      const counts = await this.redis.client.mget(...keys.map(({ key }) => key));

      keys.forEach(({ limit }, index) => {
        const count = Number(counts[index] ?? 0);
        if (count >= limit) {
          throw new TooManyAttemptsError(keys[index]?.windowSeconds ?? 900);
        }
      });
    } catch (error) {
      if (error instanceof TooManyAttemptsError) {
        throw error;
      }
      this.logger.warn(`Attempt limiting not working (Redis): ${describe(error)}`);
    }
  }

  /** Increments the counters after a failure, (re)setting their window. */
  async recordFailure(email: string, ip: string | null): Promise<void> {
    try {
      const pipeline = this.redis.client.multi();
      for (const { key, windowSeconds } of this.keysFor(email, ip)) {
        // Fixed window, not sliding: `expire` only sets the deadline on the first
        // attempt of the series (`NX`), otherwise a patient attacker would keep their
        // own victim locked out indefinitely.
        pipeline.incr(key).expire(key, windowSeconds, 'NX');
      }
      await pipeline.exec();
    } catch (error) {
      this.logger.warn(`Failed sign-in not counted: ${describe(error)}`);
    }
  }

  /** A successful sign-in wipes the account's slate — not the IP's. */
  async clear(email: string): Promise<void> {
    try {
      await this.redis.client.del(`${RULES.account.key}${fingerprint(email)}`);
    } catch (error) {
      this.logger.warn(`Attempt counter not reset: ${describe(error)}`);
    }
  }

  private keysFor(email: string, ip: string | null): ThrottleRule[] {
    const rules = [{ ...RULES.account, key: `${RULES.account.key}${fingerprint(email)}` }];

    if (ip) {
      rules.push({ ...RULES.address, key: `${RULES.address.key}${fingerprint(ip)}` });
    }

    return rules;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
