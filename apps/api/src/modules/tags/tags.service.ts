import { Injectable } from '@nestjs/common';
import type { CreateTag, Tag, UpdateTag } from '@open-wallet/contracts';
import { Prisma } from '@open-wallet/db';
import type { z } from 'zod';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

type CreateInput = z.infer<typeof CreateTag>;
type UpdateInput = z.infer<typeof UpdateTag> & { id: string };

const WITH_COUNT = { _count: { select: { transactions: true } } } as const;

type Row = { id: string; name: string; color: string | null; _count: { transactions: number } };

/**
 * The name is unique per household: the database guarantees it, its refusal is
 * translated.
 */
function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class TagsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<Tag[]> {
    const rows = await this.prisma.client.tag.findMany({
      include: WITH_COUNT,
      orderBy: { name: 'asc' },
    });
    return rows.map(toDto);
  }

  async create(input: CreateInput): Promise<Tag> {
    try {
      const row = await this.prisma.client.tag.create({
        data: { tenantId: this.prisma.tenantId, name: input.name, color: input.color ?? null },
        include: WITH_COUNT,
      });
      return toDto(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw LedgerErrors.conflict(`Tag "${input.name}" already exists.`);
      }
      throw error;
    }
  }

  async update(input: UpdateInput): Promise<Tag> {
    await this.require(input.id);
    try {
      const row = await this.prisma.client.tag.update({
        where: { id: input.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
        },
        include: WITH_COUNT,
      });
      return toDto(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw LedgerErrors.conflict(`Tag "${input.name}" already exists.`);
      }
      throw error;
    }
  }

  async remove(id: string): Promise<{ id: string }> {
    await this.require(id);
    await this.prisma.client.tag.delete({ where: { id } });
    return { id };
  }

  async forTransaction(transactionId: string): Promise<Tag[]> {
    await this.requireTransaction(transactionId);
    const rows = await this.prisma.client.tag.findMany({
      where: { transactions: { some: { transactionId } } },
      include: WITH_COUNT,
      orderBy: { name: 'asc' },
    });
    return rows.map(toDto);
  }

  /**
   * Replaces a transaction's tags. The join table has no household column: transaction
   * and tags are first found through the scoped client, which prevents linking two
   * households together.
   */
  async setForTransaction(transactionId: string, tagIds: readonly string[]): Promise<Tag[]> {
    await this.requireTransaction(transactionId);
    const wanted = [...new Set(tagIds)];
    const found = await this.prisma.client.tag.count({ where: { id: { in: wanted } } });
    if (found !== wanted.length) {
      throw LedgerErrors.notFound('One of the tags was not found in this household.');
    }

    await this.prisma.client.$transaction(async (tx) => {
      await tx.tagOnTransaction.deleteMany({ where: { transactionId } });
      if (wanted.length > 0) {
        await tx.tagOnTransaction.createMany({
          data: wanted.map((tagId) => ({ transactionId, tagId })),
        });
      }
    });

    return this.forTransaction(transactionId);
  }

  private async require(id: string): Promise<void> {
    const row = await this.prisma.client.tag.findFirst({ where: { id }, select: { id: true } });
    if (!row) {
      throw LedgerErrors.notFound(`Tag ${id} not found`);
    }
  }

  private async requireTransaction(id: string): Promise<void> {
    const row = await this.prisma.client.transaction.findFirst({
      where: { id },
      select: { id: true },
    });
    if (!row) {
      throw LedgerErrors.notFound(`Transaction ${id} not found`);
    }
  }
}

function toDto(row: Row): Tag {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    transactionCount: row._count.transactions,
  };
}
