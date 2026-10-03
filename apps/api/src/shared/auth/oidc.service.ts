import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import * as client from 'openid-client';
import { SERVER_ENV } from '../config/env.module.js';

/** Claims required from the provider. `groups` carries the household attachment. */
export interface OidcIdentity {
  sub: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  locale: string | null;
  groups: string[];
}

export interface AuthorizationRequest {
  url: string;
  state: string;
  codeVerifier: string;
  nonce: string;
}

/**
 * Nest is the OIDC Relying Party — not the front end.
 *
 * Direct consequence: no token ever reaches the browser, and there is a single session
 * authority. The front end only knows its cookie — exactly the same as for a password
 * sign-in.
 *
 * The service remains injectable even without a configured provider: `isConfigured`
 * then answers `false`, and that is what `/auth/providers` announces so that the front
 * end does not show a button leading nowhere.
 */
@Injectable()
export class OidcService implements OnModuleInit {
  private readonly logger = new Logger(OidcService.name);
  private configuration?: client.Configuration;

  constructor(@Inject(SERVER_ENV) private readonly env: ServerEnv) {}

  get isConfigured(): boolean {
    return Boolean(this.env.OIDC_ISSUER && this.env.OIDC_CLIENT_ID && this.env.OIDC_CLIENT_SECRET);
  }

  get redirectUri(): string {
    return `${this.env.APP_URL}/api/auth/callback`;
  }

  async onModuleInit(): Promise<void> {
    if (!this.isConfigured) {
      this.logger.log(
        'No OIDC provider configured: sign-in is by password. ' +
          'To add an SSO, fill in OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET.',
      );
      return;
    }

    try {
      await this.discover();
      this.logger.log(`OIDC provider discovered: ${this.env.OIDC_ISSUER}`);
    } catch (error) {
      // Do not prevent the API from starting: an identity provider takes time to come
      // up, and discovery will be retried at the first sign-in.
      this.logger.warn(
        `OIDC discovery failed at startup (will retry at the first sign-in): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async discover(): Promise<client.Configuration> {
    if (this.configuration) {
      return this.configuration;
    }

    const issuer = new URL(this.env.OIDC_ISSUER as string);
    // A development provider often runs over HTTP on localhost; openid-client requires
    // HTTPS by default, which is a good thing elsewhere.
    const executors =
      issuer.protocol === 'http:' ? { execute: [client.allowInsecureRequests] } : undefined;

    this.configuration = await client.discovery(
      issuer,
      this.env.OIDC_CLIENT_ID as string,
      this.env.OIDC_CLIENT_SECRET as string,
      undefined,
      executors,
    );

    return this.configuration;
  }

  /** Builds the authorization URL (Authorization Code + PKCE). */
  async createAuthorizationRequest(): Promise<AuthorizationRequest> {
    const configuration = await this.discover();

    const codeVerifier = client.randomPKCECodeVerifier();
    const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
    const state = client.randomState();
    const nonce = client.randomNonce();

    const url = client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.redirectUri,
      scope: 'openid profile email',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
      nonce,
    });

    return { url: url.href, state, codeVerifier, nonce };
  }

  /** Exchanges the code for tokens, then extracts the identity from them. */
  async completeAuthorization(
    currentUrl: URL,
    expected: { state: string; codeVerifier: string; nonce: string },
  ): Promise<{ identity: OidcIdentity; idToken: string }> {
    const configuration = await this.discover();

    const tokens = await client.authorizationCodeGrant(configuration, currentUrl, {
      pkceCodeVerifier: expected.codeVerifier,
      expectedState: expected.state,
      expectedNonce: expected.nonce,
    });

    const claims = tokens.claims();
    if (!claims?.sub) {
      throw new Error('The provider did not return a `sub`.');
    }

    const info = await client.fetchUserInfo(configuration, tokens.access_token, claims.sub);

    const email = (info.email ?? claims.email) as string | undefined;
    if (!email) {
      throw new Error('The provider did not return an email address.');
    }

    const rawGroups = (info.groups ?? claims.groups) as unknown;

    return {
      idToken: tokens.id_token as string,
      identity: {
        sub: claims.sub,
        email,
        displayName: (info.name ?? info.preferred_username ?? null) as string | null,
        avatarUrl: (info.picture ?? null) as string | null,
        locale: (info.locale ?? null) as string | null,
        groups: Array.isArray(rawGroups) ? rawGroups.map(String) : [],
      },
    };
  }

  /** Provider-side logout URL, so as not to leave a session open there. */
  async buildLogoutUrl(idToken: string): Promise<string | null> {
    try {
      const configuration = await this.discover();
      const url = client.buildEndSessionUrl(configuration, {
        id_token_hint: idToken,
        post_logout_redirect_uri: this.env.APP_URL,
      });
      return url.href;
    } catch (error) {
      this.logger.warn(
        `Provider-side logout unavailable: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }
}
