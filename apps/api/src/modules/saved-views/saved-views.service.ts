import { Injectable } from '@nestjs/common';
import type { CreateSavedView, SavedView, SavedViewFilters } from '@open-wallet/contracts';
import type { Prisma } from '@open-wallet/db';
import type { z } from 'zod';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

type CreateInput = z.infer<typeof CreateSavedView>;

@Injectable()
export class SavedViewsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Visible views: one's own and those shared with the household.
   *
   * Another member's views stay invisible — a personal view is a screen setting, not
   * household data.
   */
  async list(userId: string): Promise<SavedView[]> {
    const rows = await this.prisma.client.savedView.findMany({
      where: { OR: [{ userId }, { userId: null }] },
      orderBy: [{ isPinned: 'desc' }, { position: 'asc' }, { name: 'asc' }],
    });

    return rows.map((row) => this.toDto(row));
  }

  async create(input: CreateInput, userId: string): Promise<SavedView> {
    const count = await this.prisma.client.savedView.count();

    const row = await this.prisma.client.savedView.create({
      data: {
        tenantId: this.prisma.tenantId,
        userId: input.shared ? null : userId,
        name: input.name,
        icon: input.icon ?? null,
        filters: input.filters as Prisma.InputJsonValue,
        isPinned: input.isPinned,
        position: count,
      },
    });

    return this.toDto(row);
  }

  async remove(id: string, userId: string): Promise<{ id: string }> {
    const existing = await this.prisma.client.savedView.findFirst({
      where: { id, OR: [{ userId }, { userId: null }] },
    });

    if (!existing) {
      throw LedgerErrors.notFound(`View ${id} not found`);
    }

    await this.prisma.client.savedView.delete({ where: { id } });
    return { id };
  }

  private toDto(row: {
    id: string;
    name: string;
    icon: string | null;
    filters: unknown;
    isPinned: boolean;
    position: number;
    userId: string | null;
  }): SavedView {
    return {
      id: row.id,
      name: row.name,
      icon: row.icon,
      filters: (row.filters ?? {}) as SavedViewFilters,
      isPinned: row.isPinned,
      position: row.position,
      userId: row.userId,
    };
  }
}
