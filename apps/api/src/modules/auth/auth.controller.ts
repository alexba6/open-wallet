import { Controller, Get, Inject, Logger, Query, Req, Res } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import type { Request, Response } from 'express';
import { AuthAuditService } from '../../shared/auth/auth-audit.service.js';
import { OidcService } from '../../shared/auth/oidc.service.js';
import { NoTenantError, ProvisioningService } from '../../shared/auth/provisioning.service.js';
import { Public } from '../../shared/auth/public.decorator.js';
import { safeNext } from '../../shared/auth/safe-next.js';
import { SESSION_COOKIE } from '../../shared/auth/session.cookie.js';
import { SessionService } from '../../shared/auth/session.service.js';
import { SERVER_ENV } from '../../shared/config/env.module.js';

/**
 * SSO as browser redirects.
 *
 * These three routes cannot live in the oRPC contract: they return `302`s rather than
 * JSON, and are consumed by changing the page URL, not with `fetch`. Local sign-in, on
 * the other hand, is an ordinary JSON call — see `CredentialsController`.
 */
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly oidc: OidcService,
    private readonly sessions: SessionService,
    private readonly provisioning: ProvisioningService,
    private readonly audit: AuthAuditService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  private get cookieSecure(): boolean {
    return this.env.APP_URL.startsWith('https://');
  }

  /** Starts the flow: redirects to the OIDC provider. */
  @Public()
  @Get('oidc/login')
  async login(@Query('next') next: string | undefined, @Res() response: Response): Promise<void> {
    if (!this.oidc.isConfigured) {
      response
        .status(503)
        .send(
          'No OIDC provider configured (see OIDC_* in .env). Password sign-in remains available on /login.',
        );
      return;
    }

    const request = await this.oidc.createAuthorizationRequest();

    await this.sessions.startLoginFlow(request.state, {
      codeVerifier: request.codeVerifier,
      nonce: request.nonce,
      next: safeNext(next),
    });

    response.redirect(request.url);
  }

  /** Return from the provider: exchanges the code, provisions, opens the session. */
  @Public()
  @Get('callback')
  async callback(@Req() request: Request, @Res() response: Response): Promise<void> {
    const state = typeof request.query.state === 'string' ? request.query.state : null;
    const flow = state ? await this.sessions.consumeLoginFlow(state) : null;

    if (!state || !flow) {
      // Unknown `state`: replayed or expired link, or a CSRF attempt.
      response.status(400).send('Invalid or expired sign-in request. Try again from /.');
      return;
    }

    try {
      const currentUrl = new URL(`${this.env.APP_URL}${request.originalUrl}`);
      const { identity, idToken } = await this.oidc.completeAuthorization(currentUrl, {
        state,
        codeVerifier: flow.codeVerifier,
        nonce: flow.nonce,
      });

      const { userId, tenantId } = await this.provisioning.provision(identity);

      const sessionId = await this.sessions.create({
        userId,
        tenantId,
        authMethod: 'OIDC',
        oidcSub: identity.sub,
        idToken,
      });

      SESSION_COOKIE.set(response, sessionId, this.cookieSecure, this.env.SESSION_TTL_SECONDS);
      await this.audit.recordLogin(userId, tenantId, 'OIDC', request);
      this.logger.log(`Session opened for ${identity.email} (SSO) on household ${tenantId}.`);

      response.redirect(flow.next);
    } catch (error) {
      if (error instanceof NoTenantError) {
        response.status(403).send(error.message);
        return;
      }

      this.logger.error(
        `Authentication callback failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      response.status(400).send('Authentication failed.');
    }
  }

  /** Closes the session here, then at the provider if it came from there. */
  @Public()
  @Get('logout')
  async logout(@Req() request: Request, @Res() response: Response): Promise<void> {
    const sessionId = SESSION_COOKIE.read(request);
    const session = sessionId ? await this.sessions.destroy(sessionId) : null;

    SESSION_COOKIE.clear(response, this.cookieSecure);

    // Without this step, "signing out" then back in would reopen the session without
    // asking for anything: misleading. A session opened with a password, however, has
    // nothing to close elsewhere — sending it to the provider would sign it out of an
    // SSO it never entered.
    const providerLogout =
      session?.authMethod === 'OIDC' && session.idToken
        ? await this.oidc.buildLogoutUrl(session.idToken)
        : null;

    response.redirect(providerLogout ?? `${this.env.APP_URL}/login`);
  }
}
