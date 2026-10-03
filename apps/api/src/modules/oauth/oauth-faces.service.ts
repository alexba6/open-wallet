import { Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import type { Request } from 'express';
import { SERVER_ENV } from '../../shared/config/env.module.js';
import { MCP_RESOURCE_PATH } from './oauth.constants.js';

/**
 * An address under which the authorization server presents itself.
 *
 * There are two: the internal address (`APP_URL`, for a local client such as Claude
 * Code) and the public address (`OAUTH_PUBLIC_URL`, for Claude's servers). The MCP
 * specification requires the announced resource to be exactly the URL entered in the
 * client, and the token to be bound to it: the face is therefore chosen from the
 * received host name, and each one issues tokens valid for its own resource only.
 */
export interface OAuthFace {
  /**
   * `https://open-wallet.example.com`: issuer and base of the server-to-server
   * endpoints.
   */
  origin: string;
  issuer: string;
  /** `https://open-wallet.example.com/api/mcp`: the audience of the tokens. */
  resource: string;
}

function faceFor(origin: string): OAuthFace {
  const normalized = new URL(origin).origin;
  return { origin: normalized, issuer: normalized, resource: `${normalized}${MCP_RESOURCE_PATH}` };
}

@Injectable()
export class OAuthFacesService {
  readonly internal: OAuthFace;
  readonly all: readonly OAuthFace[];

  /**
   * Authorization always happens in the user's browser, hence on the internal address:
   * that is where sign-in and the consent screen live, never exposed on the Internet.
   */
  readonly authorizationEndpoint: string;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.internal = faceFor(env.APP_URL);
    this.all = env.OAUTH_PUBLIC_URL
      ? [this.internal, faceFor(env.OAUTH_PUBLIC_URL)]
      : [this.internal];
    this.authorizationEndpoint = `${this.internal.origin}/api/oauth/authorize`;
  }

  /**
   * Face of the request, from its host name. An unknown name (direct access to the API
   * in development, a probe) falls back to the internal address.
   */
  forRequest(request: Request): OAuthFace {
    const host = request.hostname;
    return this.all.find((face) => new URL(face.origin).hostname === host) ?? this.internal;
  }

  /** Face whose resource is exactly the one requested, otherwise nothing. */
  forResource(resource: string): OAuthFace | undefined {
    return this.all.find((face) => face.resource === resource);
  }
}
