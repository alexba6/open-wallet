import { Injectable, Logger } from '@nestjs/common';
import type { AuthMethod } from '@open-wallet/contracts';
import type { Request } from 'express';
import { RequestContextStorage } from '../context/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Trace of sign-ins in the household's audit log.
 *
 * Written with the `system` client and not the scoped one: when the row leaves, the
 * request context does not carry a household yet — the sign-in is precisely what has
 * just determined it. The `tenantId` is therefore passed explicitly, and it is the only
 * write path here.
 */
@Injectable()
export class AuthAuditService {
  private readonly logger = new Logger(AuthAuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async recordLogin(
    userId: string,
    tenantId: string,
    method: AuthMethod,
    request: Request,
  ): Promise<void> {
    try {
      await this.prisma.system.auditLog.create({
        data: {
          tenantId,
          actorUserId: userId,
          action: 'LOGIN',
          entityType: 'Session',
          entityId: userId,
          patch: [{ op: 'replace', path: '/authMethod', from: null, value: method }],
          ip: clientIp(request),
          userAgent: request.get('user-agent')?.slice(0, 512) ?? null,
          requestId: RequestContextStorage.get()?.requestId ?? null,
        },
      });
    } catch (error) {
      // A successful sign-in must not fail because its trace could not be written — but
      // the missing trace must show in the logs.
      this.logger.warn(
        `Sign-in not logged: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/**
 * Client address behind the reverse proxy.
 *
 * We rely on `request.ip`, hence on the `trust proxy` set in `main.ts`: Express infers
 * the address by walking `x-forwarded-for` back only by the declared number of hops.
 * Reading the header ourselves would mean taking at its word a value the client writes
 * — enough to make up a fresh address on every attempt, and turn IP rate limiting into
 * pure decoration.
 */
export function clientIp(request: Request): string | null {
  return request.ip ?? null;
}
