import { Injectable } from '@nestjs/common';
import type { AuditLogEntry, AuditLogPage } from '@open-wallet/contracts';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

interface Cursor {
  createdAt: string;
  id: string;
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(`${cursor.createdAt}|${cursor.id}`, 'utf8').toString('base64url');
}

function decodeCursor(raw: string): Cursor | null {
  const [createdAt, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  return createdAt && id ? { createdAt, id } : null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(input: {
    entityType?: string;
    cursor?: string;
    limit: number;
  }): Promise<AuditLogPage> {
    const cursor = input.cursor ? decodeCursor(input.cursor) : null;

    const rows = await this.prisma.client.auditLog.findMany({
      where: {
        ...(input.entityType ? { entityType: input.entityType } : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: new Date(cursor.createdAt) } },
                { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      include: { actor: { select: { email: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
    });

    const hasMore = rows.length > input.limit;
    const page = hasMore ? rows.slice(0, input.limit) : rows;
    const last = page.at(-1);

    return {
      items: page.map(
        (row): AuditLogEntry => ({
          id: row.id,
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          actorEmail: row.actor?.email ?? null,
          via: row.userAgent,
          patch: row.patch as AuditLogEntry['patch'],
          createdAt: row.createdAt.toISOString(),
        }),
      ),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
    };
  }
}
