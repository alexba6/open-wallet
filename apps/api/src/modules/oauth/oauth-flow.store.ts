import { Injectable } from '@nestjs/common';
import type { OAuthScope } from '@open-wallet/contracts';
import { RedisService } from '../../shared/redis/redis.service.js';
import { randomToken, sha256 } from './crypto.js';
import {
  AUTHORIZATION_CODE_TTL_SECONDS,
  AUTHORIZATION_REQUEST_TTL_SECONDS,
  USED_CODE_MEMORY_SECONDS,
} from './oauth.constants.js';

/** A validated request, awaiting consent. */
export interface PendingAuthorization {
  /** Internal identifier of the client (`OAuthClient.id`). */
  clientRef: string;
  redirectUri: string;
  state: string | undefined;
  codeChallenge: string;
  scopes: OAuthScope[];
  offlineAccess: boolean;
  resource: string;
  /** Issuer the client discovered, returned in `iss` (RFC 9207). */
  issuer: string;
  expiresAt: number;
}

/** What an authorization code gives access to, frozen at consent time. */
export interface AuthorizationCodeData {
  clientRef: string;
  redirectUri: string;
  codeChallenge: string;
  userId: string;
  tenantId: string;
  scopes: OAuthScope[];
  offlineAccess: boolean;
  resource: string;
}

const REQUEST_PREFIX = 'oauth:req:';
const CODE_PREFIX = 'oauth:code:';
const USED_CODE_PREFIX = 'oauth:code-used:';

/**
 * Requests and codes, in Redis: they are ephemeral by nature, and Redis expires them
 * without a cleanup job.
 *
 * Codes are stored under their digest: reading Redis yields no usable code.
 */
@Injectable()
export class OAuthFlowStore {
  constructor(private readonly redis: RedisService) {}

  async saveRequest(data: Omit<PendingAuthorization, 'expiresAt'>): Promise<string> {
    const id = randomToken();
    const payload: PendingAuthorization = {
      ...data,
      expiresAt: Date.now() + AUTHORIZATION_REQUEST_TTL_SECONDS * 1000,
    };
    await this.redis.client.set(
      `${REQUEST_PREFIX}${id}`,
      JSON.stringify(payload),
      'EX',
      AUTHORIZATION_REQUEST_TTL_SECONDS,
    );
    return id;
  }

  async getRequest(id: string): Promise<PendingAuthorization | null> {
    const raw = await this.redis.client.get(`${REQUEST_PREFIX}${id}`);
    return raw ? (JSON.parse(raw) as PendingAuthorization) : null;
  }

  /** Reads and deletes: a request only gets one answer. */
  async consumeRequest(id: string): Promise<PendingAuthorization | null> {
    const raw = await this.redis.client.getdel(`${REQUEST_PREFIX}${id}`);
    return raw ? (JSON.parse(raw) as PendingAuthorization) : null;
  }

  async issueCode(data: AuthorizationCodeData): Promise<string> {
    const code = randomToken();
    await this.redis.client.set(
      `${CODE_PREFIX}${sha256(code)}`,
      JSON.stringify(data),
      'EX',
      AUTHORIZATION_CODE_TTL_SECONDS,
    );
    return code;
  }

  /** Reads and deletes: a code is only exchanged once. */
  async consumeCode(code: string): Promise<AuthorizationCodeData | null> {
    const raw = await this.redis.client.getdel(`${CODE_PREFIX}${sha256(code)}`);
    return raw ? (JSON.parse(raw) as AuthorizationCodeData) : null;
  }

  /** Remembers which grant a code produced, to recognize a replay. */
  async rememberUsedCode(code: string, grantId: string): Promise<void> {
    await this.redis.client.set(
      `${USED_CODE_PREFIX}${sha256(code)}`,
      grantId,
      'EX',
      USED_CODE_MEMORY_SECONDS,
    );
  }

  async grantOfUsedCode(code: string): Promise<string | null> {
    return this.redis.client.get(`${USED_CODE_PREFIX}${sha256(code)}`);
  }
}
