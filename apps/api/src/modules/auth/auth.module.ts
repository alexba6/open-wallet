import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from '../../shared/auth/auth.guard.js';
import { AuthAuditService } from '../../shared/auth/auth-audit.service.js';
import { CredentialsService } from '../../shared/auth/credentials.service.js';
import { LoginThrottleService } from '../../shared/auth/login-throttle.service.js';
import { OidcService } from '../../shared/auth/oidc.service.js';
import { PasswordService } from '../../shared/auth/password.service.js';
import { ProvisioningService } from '../../shared/auth/provisioning.service.js';
import { SessionService } from '../../shared/auth/session.service.js';
import { AuthController } from './auth.controller.js';
import { CredentialsController } from './credentials.controller.js';
import { SessionController } from './session.controller.js';

@Module({
  controllers: [AuthController, CredentialsController, SessionController],
  providers: [
    OidcService,
    SessionService,
    ProvisioningService,
    PasswordService,
    CredentialsService,
    LoginThrottleService,
    AuthAuditService,
    // Global guard: protected by default, exposed by explicit decision.
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [SessionService, ProvisioningService, CredentialsService, PasswordService],
})
export class AuthModule {}
