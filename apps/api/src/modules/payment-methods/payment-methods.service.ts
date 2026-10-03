import { Injectable } from '@nestjs/common';
import type {
  CreatePaymentMethod,
  PaymentMethod,
  UpdatePaymentMethod,
} from '@open-wallet/contracts';
import type { z } from 'zod';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

type CreateInput = z.infer<typeof CreatePaymentMethod>;
type UpdateInput = z.infer<typeof UpdatePaymentMethod> & { id: string };

const WITH_ACCOUNT = { account: { select: { name: true } } } as const;

type Row = {
  id: string;
  accountId: string;
  ownerUserId: string | null;
  type: PaymentMethod['type'];
  label: string;
  last4: string | null;
  isDefault: boolean;
  isArchived: boolean;
  account: { name: string };
};

@Injectable()
export class PaymentMethodsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(includeArchived: boolean): Promise<PaymentMethod[]> {
    const rows = await this.prisma.client.paymentMethod.findMany({
      where: includeArchived ? {} : { isArchived: false },
      include: WITH_ACCOUNT,
      orderBy: [{ isDefault: 'desc' }, { label: 'asc' }],
    });
    return rows.map(toDto);
  }

  async create(input: CreateInput, userId: string): Promise<PaymentMethod> {
    await this.assertRealAccount(input.accountId);

    const row = await this.prisma.client.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.paymentMethod.updateMany({
          where: { accountId: input.accountId },
          data: { isDefault: false },
        });
      }
      return tx.paymentMethod.create({
        data: {
          tenantId: this.prisma.tenantId,
          accountId: input.accountId,
          ownerUserId: input.personal ? userId : null,
          type: input.type,
          label: input.label,
          last4: input.last4 ?? null,
          isDefault: input.isDefault,
        },
        include: WITH_ACCOUNT,
      });
    });
    return toDto(row);
  }

  async update(input: UpdateInput): Promise<PaymentMethod> {
    const existing = await this.require(input.id);

    const row = await this.prisma.client.$transaction(async (tx) => {
      // A single default method per account: appointing one demotes the other.
      if (input.isDefault) {
        await tx.paymentMethod.updateMany({
          where: { accountId: existing.accountId, NOT: { id: input.id } },
          data: { isDefault: false },
        });
      }
      return tx.paymentMethod.update({
        where: { id: input.id },
        data: {
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.last4 !== undefined ? { last4: input.last4 } : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        },
        include: WITH_ACCOUNT,
      });
    });
    return toDto(row);
  }

  async archive(id: string, archived: boolean): Promise<PaymentMethod> {
    await this.require(id);
    const row = await this.prisma.client.paymentMethod.update({
      where: { id },
      // An archived method is no longer offered: it cannot remain the default.
      data: { isArchived: archived, ...(archived ? { isDefault: false } : {}) },
      include: WITH_ACCOUNT,
    });
    return toDto(row);
  }

  private async require(id: string): Promise<{ accountId: string }> {
    const row = await this.prisma.client.paymentMethod.findFirst({
      where: { id },
      select: { accountId: true },
    });
    if (!row) {
      throw LedgerErrors.notFound(`Payment method ${id} not found`);
    }
    return row;
  }

  private async assertRealAccount(id: string): Promise<void> {
    const account = await this.prisma.client.account.findFirst({
      where: { id, kind: { in: ['ASSET', 'LIABILITY'] } },
      select: { id: true },
    });
    if (!account) {
      throw LedgerErrors.unprocessable(
        'A payment method is attached to a real account of the household (checking, card…).',
      );
    }
  }
}

function toDto(row: Row): PaymentMethod {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName: row.account.name,
    type: row.type,
    label: row.label,
    last4: row.last4,
    ownerUserId: row.ownerUserId,
    isDefault: row.isDefault,
    isArchived: row.isArchived,
  };
}
