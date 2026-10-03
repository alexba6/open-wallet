import { Injectable } from '@nestjs/common';
import type { AccountKind, AccountRef } from '@open-wallet/domain';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type { AccountLookupPort } from '../application/ports.js';

@Injectable()
export class PrismaAccountLookup implements AccountLookupPort {
  constructor(private readonly prisma: PrismaService) {}

  async findRefs(ids: readonly string[]): Promise<Map<string, AccountRef>> {
    if (ids.length === 0) {
      return new Map();
    }

    const accounts = await this.prisma.client.account.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, kind: true },
    });

    return new Map(
      accounts.map((account) => [
        account.id,
        { id: account.id, kind: account.kind as AccountKind },
      ]),
    );
  }

  async findSystemAccount(slug: string): Promise<AccountRef | null> {
    const account = await this.prisma.client.account.findFirst({
      where: { slug, isSystem: true },
      select: { id: true, kind: true },
    });

    return account ? { id: account.id, kind: account.kind as AccountKind } : null;
  }
}
