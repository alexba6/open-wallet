import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import type { AuthMethod } from '@open-wallet/contracts';
import { SERVER_ENV } from '../config/env.module.js';
import { RedisService } from '../redis/redis.service.js';

/** Content of a session. No token ever leaves it for the browser. */
export interface SessionData {
  userId: string;
  tenantId: string;
  /** Method that opened the session — it decides the form of the logout. */
  authMethod: AuthMethod;
  /** Set for an OIDC session only. */
  oidcSub: string | null;
  /**
   * Kept for the `id_token_hint` of the RP-initiated logout, hence null on a session
   * opened with a password: there is then no remote session to close.
   */
  idToken: string | null;
  createdAt: number;
}

/** Transient state of a sign-in in progress (PKCE, anti-replay, destination). */
export interface LoginFlowState {
  codeVerifier: string;
  nonce: string;
  next: string;
}

const SESSION_PREFIX = 'sess:';
const USER_SESSIONS_PREFIX = 'sess-user:';
const LOGIN_PREFIX = 'login:';
const LOGIN_TTL_SECONDS = 600;

/**
 * Opaque sessions in Redis.
 *
 * The cookie only carries a random 256-bit identifier: nothing to decode on the client
 * side, immediate revocation on the server side. It is the only session authority of
 * the system — above all, no NextAuth alongside.
 */
@Injectable()
export class SessionService {
  private readonly ttl: number;

  constructor(
    private readonly redis: RedisService,
    @Inject(SERVER_ENV) env: ServerEnv,
  ) {
    this.ttl = env.SESSION_TTL_SECONDS;
  }

  private static newId(): string {
    return randomBytes(32).toString('base64url');
  }

  // ── Flux de login ────────────────────────────────────────────────────────

  async startLoginFlow(state: string, data: LoginFlowState): Promise<void> {
    await this.redis.client.set(
      `${LOGIN_PREFIX}${state}`,
      JSON.stringify(data),
      'EX',
      LOGIN_TTL_SECONDS,
    );
  }

  /** Reads and deletes in the same move: a `state` is used only once. */
  async consumeLoginFlow(state: string): Promise<LoginFlowState | null> {
    const key = `${LOGIN_PREFIX}${state}`;
    const raw = await this.redis.client.getdel(key);
    return raw ? (JSON.parse(raw) as LoginFlowState) : null;
  }

  // ── Sessions ─────────────────────────────────────────────────────────────

  async create(data: Omit<SessionData, 'createdAt'>): Promise<string> {
    const sessionId = SessionService.newId();
    const payload: SessionData = { ...data, createdAt: Date.now() };

    await this.redis.client
      .multi()
      .set(`${SESSION_PREFIX}${sessionId}`, JSON.stringify(payload), 'EX', this.ttl)
      // Reverse index: allows revoking all of a user's sessions.
      .sadd(`${USER_SESSIONS_PREFIX}${data.userId}`, sessionId)
      .expire(`${USER_SESSIONS_PREFIX}${data.userId}`, this.ttl)
      .exec();

    return sessionId;
  }

  async get(sessionId: string): Promise<SessionData | null> {
    const raw = await this.redis.client.get(`${SESSION_PREFIX}${sessionId}`);
    if (!raw) {
      return null;
    }

    // Sliding window: a session in use stays alive.
    await this.redis.client.expire(`${SESSION_PREFIX}${sessionId}`, this.ttl);
    return JSON.parse(raw) as SessionData;
  }

  /**
   * Moves the session to another household, without reopening it.
   *
   * Reopening a session on every switch would rotate the cookie and detach the reverse
   * index of the user's sessions; here only the active household changes, and the
   * remaining TTL is kept — switching households is no reason to extend a session, nor
   * to shorten it.
   */
  async setTenant(sessionId: string, tenantId: string): Promise<void> {
    const key = `${SESSION_PREFIX}${sessionId}`;
    const raw = await this.redis.client.get(key);

    if (!raw) {
      return;
    }

    const ttl = await this.redis.client.ttl(key);
    const payload: SessionData = { ...(JSON.parse(raw) as SessionData), tenantId };

    await this.redis.client.set(key, JSON.stringify(payload), 'EX', ttl > 0 ? ttl : this.ttl);
  }

  async destroy(sessionId: string): Promise<SessionData | null> {
    const existing = await this.get(sessionId);
    await this.redis.client.del(`${SESSION_PREFIX}${sessionId}`);

    if (existing) {
      await this.redis.client.srem(`${USER_SESSIONS_PREFIX}${existing.userId}`, sessionId);
    }

    return existing;
  }

  /**
   * Revokes a user's sessions — rights withdrawn, compromised account, password
   * changed.
   *
   * `keepSessionId` spares the calling session: without it, changing your password
   * would sign out the very tab you just did it from.
   */
  async destroyAllForUser(userId: string, keepSessionId?: string): Promise<number> {
    const key = `${USER_SESSIONS_PREFIX}${userId}`;
    const sessionIds = (await this.redis.client.smembers(key)).filter((id) => id !== keepSessionId);

    if (sessionIds.length === 0) {
      return 0;
    }

    await this.redis.client
      .multi()
      .del(...sessionIds.map((id) => `${SESSION_PREFIX}${id}`))
      .srem(key, ...sessionIds)
      .exec();

    return sessionIds.length;
  }
}
