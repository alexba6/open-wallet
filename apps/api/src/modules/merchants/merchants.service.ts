import { Injectable } from '@nestjs/common';
import type { CreateMerchant, Merchant, UpdateMerchant } from '@open-wallet/contracts';
import { normalizeProductLabel } from '@open-wallet/domain';
import type { z } from 'zod';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

type CreateInput = z.infer<typeof CreateMerchant>;
type UpdateInput = z.infer<typeof UpdateMerchant> & { id: string };

/**
 * Matching key of a merchant or an alias: the same as for products. "CB CARREFOUR 4523"
 * and "cb carrefour 4523" are equivalent.
 */
const normalize = normalizeProductLabel;

const WITH_DETAILS = {
  aliases: { select: { pattern: true }, orderBy: { occurrences: 'desc' } },
  _count: { select: { transactions: true } },
} as const;

type Row = {
  id: string;
  name: string;
  defaultCategoryId: string | null;
  website: string | null;
  aliases: { pattern: string }[];
  _count: { transactions: number };
};

@Injectable()
export class MerchantsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(input: { search?: string; limit: number }): Promise<Merchant[]> {
    const search = input.search ? normalize(input.search) : '';
    const rows = await this.prisma.client.merchant.findMany({
      where: search
        ? {
            OR: [
              { normalizedName: { contains: search } },
              { aliases: { some: { pattern: { contains: search } } } },
            ],
          }
        : {},
      include: WITH_DETAILS,
      orderBy: { name: 'asc' },
      take: input.limit,
    });
    return rows.map(toDto);
  }

  async get(id: string): Promise<Merchant> {
    const row = await this.prisma.client.merchant.findFirst({
      where: { id },
      include: WITH_DETAILS,
    });
    if (!row) {
      throw LedgerErrors.notFound(`Merchant ${id} not found`);
    }
    return toDto(row);
  }

  async create(input: CreateInput): Promise<Merchant> {
    const normalizedName = this.requireKey(input.name);
    await this.assertNameFree(normalizedName);
    if (input.defaultCategoryId) {
      await this.assertCategory(input.defaultCategoryId);
    }

    const row = await this.prisma.client.merchant.create({
      data: {
        tenantId: this.prisma.tenantId,
        name: input.name,
        normalizedName,
        defaultCategoryId: input.defaultCategoryId ?? null,
        website: input.website ?? null,
        aliases: {
          create: [...new Set((input.aliases ?? []).map(normalize).filter(Boolean))]
            .filter((pattern) => pattern !== normalizedName)
            .map((pattern) => ({ pattern })),
        },
      },
      include: WITH_DETAILS,
    });
    return toDto(row);
  }

  async update(input: UpdateInput): Promise<Merchant> {
    await this.get(input.id);

    let normalizedName: string | undefined;
    if (input.name !== undefined) {
      normalizedName = this.requireKey(input.name);
      await this.assertNameFree(normalizedName, input.id);
    }
    if (input.defaultCategoryId) {
      await this.assertCategory(input.defaultCategoryId);
    }

    const row = await this.prisma.client.merchant.update({
      where: { id: input.id },
      data: {
        ...(input.name !== undefined ? { name: input.name, normalizedName } : {}),
        ...(input.defaultCategoryId !== undefined
          ? { defaultCategoryId: input.defaultCategoryId }
          : {}),
        ...(input.website !== undefined ? { website: input.website } : {}),
      },
      include: WITH_DETAILS,
    });
    return toDto(row);
  }

  /**
   * Remembers one more label. Aliases have no household column: they are only touched
   * after the merchant has been found through the scoped client.
   */
  async addAlias(id: string, pattern: string): Promise<Merchant> {
    await this.get(id);
    const key = this.requireKey(pattern);
    await this.prisma.client.merchantAlias.upsert({
      where: { merchantId_pattern: { merchantId: id, pattern: key } },
      create: { merchantId: id, pattern: key },
      update: { occurrences: { increment: 1 } },
    });
    return this.get(id);
  }

  /**
   * Merges a duplicate into another: transactions, price observations, recurring rules
   * and documents move to the target, which also inherits the source's aliases and
   * name. Without that last point, the next entry of the old name would immediately
   * recreate the duplicate.
   */
  async merge(sourceId: string, intoId: string): Promise<Merchant> {
    if (sourceId === intoId) {
      throw LedgerErrors.unprocessable('A merchant cannot be merged with itself.');
    }

    await this.prisma.client.$transaction(async (tx) => {
      const source = await tx.merchant.findFirst({
        where: { id: sourceId },
        include: { aliases: { select: { pattern: true, occurrences: true } } },
      });
      if (!source) {
        throw LedgerErrors.notFound(`Merchant ${sourceId} not found`);
      }
      const target = await tx.merchant.findFirst({
        where: { id: intoId },
        select: { id: true, defaultCategoryId: true, website: true },
      });
      if (!target) {
        throw LedgerErrors.notFound(`Merchant ${intoId} not found`);
      }

      const moved = { merchantId: intoId };
      const from = { merchantId: sourceId };
      await tx.transaction.updateMany({ where: from, data: moved });
      await tx.priceObservation.updateMany({ where: from, data: moved });
      await tx.recurringRule.updateMany({ where: from, data: moved });
      await tx.extractedDocument.updateMany({ where: from, data: moved });

      const patterns = [{ pattern: source.normalizedName, occurrences: 1 }, ...source.aliases];
      for (const { pattern, occurrences } of patterns) {
        await tx.merchantAlias.upsert({
          where: { merchantId_pattern: { merchantId: intoId, pattern } },
          create: { merchantId: intoId, pattern, occurrences },
          update: { occurrences: { increment: occurrences } },
        });
      }

      if (
        (!target.defaultCategoryId && source.defaultCategoryId) ||
        (!target.website && source.website)
      ) {
        await tx.merchant.update({
          where: { id: intoId },
          data: {
            ...(!target.defaultCategoryId && source.defaultCategoryId
              ? { defaultCategoryId: source.defaultCategoryId }
              : {}),
            ...(!target.website && source.website ? { website: source.website } : {}),
          },
        });
      }

      await tx.merchant.delete({ where: { id: sourceId } });
    });

    return this.get(intoId);
  }

  async remove(id: string): Promise<{ id: string }> {
    const merchant = await this.get(id);
    if (merchant.transactionCount > 0) {
      throw LedgerErrors.conflict(
        `${merchant.transactionCount} transaction(s) refer to this merchant: merge it rather than delete it.`,
      );
    }
    await this.prisma.client.merchant.delete({ where: { id } });
    return { id };
  }

  private requireKey(label: string): string {
    const key = normalize(label);
    if (!key) {
      throw LedgerErrors.unprocessable(`Label without any letter or digit: "${label}"`);
    }
    return key;
  }

  private async assertNameFree(normalizedName: string, exceptId?: string): Promise<void> {
    const existing = await this.prisma.client.merchant.findFirst({
      where: { normalizedName, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { name: true },
    });
    if (existing) {
      throw LedgerErrors.conflict(`Merchant "${existing.name}" already exists.`);
    }
  }

  private async assertCategory(id: string): Promise<void> {
    const category = await this.prisma.client.account.findFirst({
      where: { id, kind: { in: ['EXPENSE', 'INCOME'] } },
      select: { id: true },
    });
    if (!category) {
      throw LedgerErrors.notFound(`Category ${id} not found in this household.`);
    }
  }
}

function toDto(row: Row): Merchant {
  return {
    id: row.id,
    name: row.name,
    defaultCategoryId: row.defaultCategoryId,
    website: row.website,
    aliases: row.aliases.map((alias) => alias.pattern),
    transactionCount: row._count.transactions,
  };
}
