import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { MembershipRole } from '@open-wallet/contracts';
import type { Request } from 'express';
import { RequestContextStorage } from '../context/request-context.js';
import { LedgerErrors } from '../orpc/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import {
  defaultRequirement,
  ROLE_KEY,
  ROLE_LABEL,
  type RoleRequirement,
  satisfies,
} from './roles.js';
import { SESSION_COOKIE } from './session.cookie.js';
import { SessionService } from './session.service.js';

/**
 * Global guard: every route is protected unless annotated with `@Public()`.
 *
 * It does three things, in this order: establish the session, check that the household
 * membership still holds, then compare the role with what the route requires.
 *
 * On failure, it throws an `ORPCError` rather than a Nest exception: the error code is
 * then the one declared in the contract, so the client can tell "not signed in" from a
 * server failure without inspecting an HTTP status.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const sessionId = SESSION_COOKIE.read(request);

    if (!sessionId) {
      throw LedgerErrors.unauthorized('No session');
    }

    const session = await this.sessions.get(sessionId);
    if (!session) {
      throw LedgerErrors.unauthorized('Session expired');
    }

    const role = await this.currentRole(sessionId, session.userId, session.tenantId);

    RequestContextStorage.patch({
      sessionId,
      userId: session.userId,
      tenantId: session.tenantId,
      role,
      authMethod: session.authMethod,
    });

    const required =
      this.reflector.getAllAndOverride<RoleRequirement>(ROLE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? defaultRequirement(request.method);

    if (!satisfies(role, required)) {
      throw LedgerErrors.forbidden(
        `This action requires the ${ROLE_LABEL[required as MembershipRole]} role; ` +
          `yours in this household is "${ROLE_LABEL[role]}".`,
      );
    }

    return true;
  }

  /**
   * Current role in the session's household — re-read from the database on every
   * request.
   *
   * Putting it in the session would save a query, but a withdrawn right would stay
   * active until the cookie expires, and its window slides: in other words,
   * indefinitely as long as the person keeps browsing. One read on the unique index
   * `(tenantId, userId)` is the price of immediate revocation.
   *
   * The system client is deliberate here: `Membership` is scoped, and the household
   * context is not open yet — it is precisely what is being established.
   */
  private async currentRole(
    sessionId: string,
    userId: string,
    tenantId: string,
  ): Promise<MembershipRole> {
    const membership = await this.prisma.system.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { role: true },
    });

    if (!membership) {
      // The account was removed from the household while its session was alive. It is
      // closed: signing back in will land it on a household where it still belongs.
      await this.sessions.destroy(sessionId);
      throw LedgerErrors.unauthorized('You no longer belong to this household.');
    }

    return membership.role;
  }
}
