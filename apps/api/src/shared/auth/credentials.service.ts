import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ServerEnv } from '@open-wallet/config';
import { SERVER_ENV } from '../config/env.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LoginThrottleService } from './login-throttle.service.js';
import { assertAcceptablePassword } from './password.policy.js';
import { PasswordService } from './password.service.js';

export class InvalidCredentialsError extends Error {
  constructor() {
    // A single message for "unknown address" and "wrong password": telling them apart
    // would reveal which addresses have an account here.
    super('Incorrect email or password.');
    this.name = 'InvalidCredentialsError';
  }
}

export class PasswordAuthDisabledError extends Error {
  constructor() {
    super('Password sign-in is disabled on this deployment.');
    this.name = 'PasswordAuthDisabledError';
  }
}

/** Normalizes the address as the database requires (unique index on `lower(email)`). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Local authentication: credential checks and secret management.
 *
 * This service neither creates a session nor sets a cookie — it only answers the
 * question "are these credentials valid?". That is what lets the controller open the
 * session exactly as after an OIDC callback, and therefore have a single session
 * creation path.
 */
@Injectable()
export class CredentialsService {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly throttle: LoginThrottleService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  get isEnabled(): boolean {
    return this.env.AUTH_PASSWORD_ENABLED;
  }

  /**
   * Validates an email / password pair and returns the user.
   *
   * @throws PasswordAuthDisabledError, TooManyAttemptsError, InvalidCredentialsError
   */
  async authenticate(
    rawEmail: string,
    plaintext: string,
    ip: string | null,
  ): Promise<{ userId: string; email: string }> {
    if (!this.isEnabled) {
      throw new PasswordAuthDisabledError();
    }

    const email = normalizeEmail(rawEmail);
    await this.throttle.assertAllowed(email, ip);

    const user = await this.prisma.system.user.findUnique({
      where: { email },
      select: { id: true, email: true, passwordHash: true },
    });

    // `verify` with a null digest still spends the time of an argon2id: a non-existent
    // account and a wrong password answer in roughly the same delay.
    const valid = await this.passwords.verify(user?.passwordHash ?? null, plaintext);

    if (!user || !valid) {
      await this.throttle.recordFailure(email, ip);
      throw new InvalidCredentialsError();
    }

    await this.throttle.clear(email);
    await this.rehashIfStale(user.id, user.passwordHash, plaintext);

    return { userId: user.id, email: user.email };
  }

  /**
   * Sets or replaces the account's password.
   *
   * `currentPassword` is required as soon as a password exists. A purely OIDC account
   * can therefore give itself one without knowing any — its current session has already
   * proven its identity to the provider.
   *
   * @throws PasswordAuthDisabledError, InvalidCredentialsError, WeakPasswordError
   */
  async setPassword(
    userId: string,
    newPassword: string,
    currentPassword: string | undefined,
  ): Promise<void> {
    if (!this.isEnabled) {
      throw new PasswordAuthDisabledError();
    }

    const user = await this.prisma.system.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, passwordHash: true },
    });

    if (user.passwordHash) {
      const valid =
        currentPassword !== undefined &&
        (await this.passwords.verify(user.passwordHash, currentPassword));

      if (!valid) {
        throw new InvalidCredentialsError();
      }
    }

    await this.writePassword(userId, user.email, newPassword);
    this.logger.log(`Password ${user.passwordHash ? 'replaced' : 'set'} for ${user.email}.`);
  }

  /**
   * Imposes a password without knowing the old one — reserved for the administration
   * command line.
   *
   * Requiring the old secret would protect nothing there: whoever runs this script
   * already controls the database, and could therefore write any digest to it. The
   * strength policy still applies.
   *
   * @throws PasswordAuthDisabledError, WeakPasswordError
   */
  async resetPassword(userId: string, newPassword: string): Promise<void> {
    if (!this.isEnabled) {
      throw new PasswordAuthDisabledError();
    }

    const user = await this.prisma.system.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });

    await this.writePassword(userId, user.email, newPassword);
    this.logger.log(`Password reset for ${user.email} (administration).`);
  }

  private async writePassword(userId: string, email: string, newPassword: string): Promise<void> {
    assertAcceptablePassword(newPassword, email);

    await this.prisma.system.user.update({
      where: { id: userId },
      data: {
        passwordHash: await this.passwords.hash(newPassword),
        passwordUpdatedAt: new Date(),
      },
    });
  }

  /** What the security screen needs to know to offer the right action. */
  async describeCredentials(userId: string): Promise<{ hasPassword: boolean; hasOidc: boolean }> {
    const user = await this.prisma.system.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true, oidcSub: true },
    });

    return { hasPassword: user.passwordHash !== null, hasOidc: user.oidcSub !== null };
  }

  /**
   * Recomputes the digest when the cost parameters have been raised since.
   *
   * This is the only moment the clear-text password is available: missing it here
   * leaves the row at the security level of its creation until the next manual rotation
   * — that is to say, in practice, forever.
   */
  private async rehashIfStale(
    userId: string,
    storedHash: string | null,
    plaintext: string,
  ): Promise<void> {
    if (!storedHash || !this.passwords.needsRehash(storedHash)) {
      return;
    }

    try {
      await this.prisma.system.user.update({
        where: { id: userId },
        data: { passwordHash: await this.passwords.hash(plaintext) },
      });
      this.logger.log('Password digest recomputed with the current parameters.');
    } catch (error) {
      // A successful sign-in must not fail because upgrading the digest failed.
      this.logger.warn(
        `Could not recompute the digest: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
