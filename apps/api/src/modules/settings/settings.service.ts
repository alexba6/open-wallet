import { Injectable, Logger } from '@nestjs/common';
import type {
  AddMember,
  Member,
  MembershipRole,
  TenantInfo,
  UpdateTenant,
} from '@open-wallet/contracts';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

/** Membership row as Prisma returns it with the joined account. */
type MembershipRow = {
  id: string;
  userId: string;
  role: MembershipRole;
  joinedAt: Date;
  user: { email: string; displayName: string | null };
};

const WITH_USER = { user: { select: { email: true, displayName: true } } } as const;

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async tenant(): Promise<TenantInfo> {
    // `Tenant` does not carry `tenantId` — it is the household itself — so the scoped
    // client does not filter it automatically: it is done here.
    const tenant = await this.prisma.client.tenant.findFirst({
      where: { id: this.prisma.tenantId },
    });

    if (!tenant) {
      throw LedgerErrors.notFound('Household not found');
    }

    return SettingsService.toInfo(tenant);
  }

  /**
   * Renames the household or changes its time zone.
   *
   * Neither the currency nor the slug: the former is assumed by every amount already
   * written, the latter by the OIDC provider's groups.
   */
  async updateTenant(input: UpdateTenant): Promise<TenantInfo> {
    if (input.name === undefined && input.timezone === undefined) {
      return this.tenant();
    }

    // The `where` carries the household explicitly, for the same reason as above.
    const tenant = await this.prisma.client.tenant.update({
      where: { id: this.prisma.tenantId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      },
    });

    return SettingsService.toInfo(tenant);
  }

  async members(): Promise<Member[]> {
    const memberships = await this.prisma.client.membership.findMany({
      include: WITH_USER,
      orderBy: { joinedAt: 'asc' },
    });

    return memberships.map(SettingsService.toMember);
  }

  /**
   * Attaches an existing account to the household.
   *
   * The account is not created: the identity lives at the OIDC provider or behind
   * `user:set`, and setting a password on someone's behalf from this screen would be a
   * bad idea. Hence the explicit 404 — it says what to do, rather than making up half
   * an account.
   */
  async addMember(input: AddMember): Promise<Member> {
    const user = await this.prisma.system.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });

    if (!user) {
      throw LedgerErrors.notFound(
        `No account for ${input.email}. Create the access first: ` +
          'pnpm --filter @open-wallet/api user:set -- --email <address> --password <secret>.',
      );
    }

    const existing = await this.prisma.client.membership.findFirst({
      where: { userId: user.id },
    });

    if (existing) {
      throw LedgerErrors.conflict('This account already belongs to the household.');
    }

    const created = await this.prisma.client.membership.create({
      data: { tenantId: this.prisma.tenantId, userId: user.id, role: input.role },
      include: WITH_USER,
    });

    this.logger.log(
      `${input.email} attached to household ${this.prisma.tenantId} (${input.role}).`,
    );
    return SettingsService.toMember(created);
  }

  async updateMemberRole(id: string, role: MembershipRole): Promise<Member> {
    const membership = await this.prisma.client.membership.findFirst({ where: { id } });

    if (!membership) {
      throw LedgerErrors.notFound('Member not found');
    }

    if (membership.role === 'OWNER' && role !== 'OWNER' && (await this.isLastOwner())) {
      throw LedgerErrors.conflict(
        'A household keeps at least one owner: appoint another one before demoting this one.',
      );
    }

    const updated = await this.prisma.client.membership.update({
      where: { id },
      data: { role },
      include: WITH_USER,
    });

    return SettingsService.toMember(updated);
  }

  /**
   * Removes someone from the household.
   *
   * The effect is immediate, with no session to revoke: the guard re-reads membership
   * on every request and closes the session if it no longer finds it.
   */
  async removeMember(id: string): Promise<{ id: string }> {
    const membership = await this.prisma.client.membership.findFirst({ where: { id } });

    if (!membership) {
      throw LedgerErrors.notFound('Member not found');
    }

    if (membership.userId === RequestContextStorage.requireUserId()) {
      throw LedgerErrors.conflict(
        'You cannot remove yourself: use "Leave this household", which checks where you end up.',
      );
    }

    if (membership.role === 'OWNER' && (await this.isLastOwner())) {
      throw LedgerErrors.conflict('A household keeps at least one owner.');
    }

    await this.prisma.client.membership.delete({ where: { id } });
    this.logger.log(`Member ${id} removed from household ${this.prisma.tenantId}.`);

    return { id };
  }

  private async isLastOwner(): Promise<boolean> {
    return (await this.prisma.client.membership.count({ where: { role: 'OWNER' } })) <= 1;
  }

  private static toInfo(tenant: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    currency: string;
  }): TenantInfo {
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      timezone: tenant.timezone,
      currency: tenant.currency,
    };
  }

  private static toMember(row: MembershipRow): Member {
    return {
      id: row.id,
      userId: row.userId,
      email: row.user.email,
      displayName: row.user.displayName,
      role: row.role,
      joinedAt: row.joinedAt.toISOString(),
    };
  }
}
