import { Controller, Inject, Logger, Req, Res } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import { contract, type SessionUser } from '@open-wallet/contracts';
import { Implement, implement } from '@orpc/nest';
import type { Request, Response } from 'express';
import { AuthAuditService, clientIp } from '../../shared/auth/auth-audit.service.js';
import {
  CredentialsService,
  InvalidCredentialsError,
  PasswordAuthDisabledError,
} from '../../shared/auth/credentials.service.js';
import { TooManyAttemptsError } from '../../shared/auth/login-throttle.service.js';
import { OidcService } from '../../shared/auth/oidc.service.js';
import { WeakPasswordError } from '../../shared/auth/password.policy.js';
import { NoTenantError, ProvisioningService } from '../../shared/auth/provisioning.service.js';
import { Public } from '../../shared/auth/public.decorator.js';
import { AnyRole } from '../../shared/auth/roles.js';
import { SESSION_COOKIE } from '../../shared/auth/session.cookie.js';
import { SessionService } from '../../shared/auth/session.service.js';
import { SERVER_ENV } from '../../shared/config/env.module.js';
import { RequestContextStorage } from '../../shared/context/request-context.js';

/**
 * Local sign-in and password management — the JSON side of auth.
 *
 * No prefix: `@Implement` already carries the contract's paths. The SSO browser
 * redirects live next door in `AuthController`; both meet at `SessionService.create`,
 * which remains the only place where a session is opened.
 *
 * `@Res()` without `passthrough`: the oRPC interceptor writes the response. The object
 * is only used to set the session cookie before it leaves.
 */
@Controller()
export class CredentialsController {
  private readonly logger = new Logger(CredentialsController.name);

  constructor(
    private readonly credentials: CredentialsService,
    private readonly sessions: SessionService,
    private readonly provisioning: ProvisioningService,
    private readonly audit: AuthAuditService,
    private readonly oidc: OidcService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  @Public()
  @Implement(contract.auth.providers)
  providers() {
    return implement(contract.auth.providers).handler(() => ({
      password: this.credentials.isEnabled,
      oidc: this.oidc.isConfigured,
      oidcLabel: this.env.OIDC_LABEL,
    }));
  }

  @Public()
  @Implement(contract.auth.login)
  login(@Req() request: Request, @Res() response: Response) {
    return implement(contract.auth.login).handler(
      async ({ input, errors }): Promise<SessionUser> => {
        const ip = clientIp(request);

        try {
          const { userId, email } = await this.credentials.authenticate(
            input.email,
            input.password,
            ip,
          );
          const tenantId = await this.provisioning.resolveTenant(userId, email);

          const sessionId = await this.sessions.create({
            userId,
            tenantId,
            authMethod: 'PASSWORD',
            oidcSub: null,
            idToken: null,
          });

          SESSION_COOKIE.set(
            response,
            sessionId,
            this.env.APP_URL.startsWith('https://'),
            this.env.SESSION_TTL_SECONDS,
          );

          await this.provisioning.touchLogin(userId);
          await this.audit.recordLogin(userId, tenantId, 'PASSWORD', request);
          this.logger.log(`Session opened for ${email} (password) on household ${tenantId}.`);

          return this.provisioning.describeSession(userId, tenantId, 'PASSWORD');
        } catch (error) {
          if (error instanceof TooManyAttemptsError) {
            throw errors.TOO_MANY_REQUESTS({ message: error.message });
          }
          if (error instanceof PasswordAuthDisabledError) {
            throw errors.NOT_IMPLEMENTED({ message: error.message });
          }
          if (error instanceof NoTenantError) {
            // The credentials were right: saying so is harmless, and it is the only way
            // for the user to understand what is missing.
            throw errors.FORBIDDEN({ message: error.message });
          }
          if (error instanceof InvalidCredentialsError) {
            throw errors.UNAUTHORIZED({ message: error.message });
          }
          throw error;
        }
      },
    );
  }

  // One's own password does not belong to the household: a read-only account must be
  // able to change it.
  @AnyRole()
  @Implement(contract.auth.changePassword)
  changePassword() {
    return implement(contract.auth.changePassword).handler(async ({ input, errors }) => {
      const userId = RequestContextStorage.requireUserId();

      try {
        await this.credentials.setPassword(userId, input.newPassword, input.currentPassword);
      } catch (error) {
        if (error instanceof PasswordAuthDisabledError) {
          throw errors.NOT_IMPLEMENTED({ message: error.message });
        }
        if (error instanceof InvalidCredentialsError) {
          throw errors.UNAUTHORIZED({ message: 'Current password is incorrect.' });
        }
        if (error instanceof WeakPasswordError) {
          throw errors.UNPROCESSABLE({ message: error.message });
        }
        throw error;
      }

      // All other sessions are dropped: changing your password is what you do when you
      // think it is compromised, and it would be absurd for an intruder already signed
      // in to stay. The current session survives — it has just proven that it knows the
      // new secret.
      const currentSessionId = RequestContextStorage.get()?.sessionId;
      const revoked = await this.sessions.destroyAllForUser(userId, currentSessionId);

      if (revoked > 0) {
        this.logger.log(`${revoked} other session(s) revoked after a password change.`);
      }

      return { ok: true as const };
    });
  }
}
