import { Injectable, Logger } from '@nestjs/common';
import type { CreateHousehold, SessionUser } from '@open-wallet/contracts';
import { seedChartOfAccounts } from '@open-wallet/db';
import { ProvisioningService } from '../../shared/auth/provisioning.service.js';
import { SessionService } from '../../shared/auth/session.service.js';
import { RequestContextStorage } from '../../shared/context/request-context.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

/**
 * The household as a collection: create one, switch to it, leave it.
 *
 * Everything here goes through the **system** client, deliberately: these operations
 * reason about households *other* than the active one — the one being created does not
 * exist yet, the one being left is not necessarily the current one. The scoped client
 * would make them invisible. Each query therefore carries its `tenantId` explicitly,
 * and membership is checked beforehand, never assumed.
 */
@Injectable()
export class HouseholdsService {
  private readonly logger = new Logger(HouseholdsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly provisioning: ProvisioningService,
  ) {}

  async create(input: CreateHousehold): Promise<SessionUser> {
    const userId = RequestContextStorage.requireUserId();
    const slug = await this.uniqueSlug(input.name);

    const tenant = await this.prisma.system.tenant.create({
      data: {
        name: input.name,
        slug,
        timezone: input.timezone,
        currency: input.currency,
      },
    });

    await this.prisma.system.membership.create({
      data: { tenantId: tenant.id, userId, role: 'OWNER' },
    });

    // A household without a chart of accounts cannot record any expense: it is
    // installed on creation, as provisioning by OIDC group does.
    const { created } = await seedChartOfAccounts(this.prisma.system, tenant.id);
    this.logger.log(`Household "${slug}" created with ${created} default accounts.`);

    return this.activate(tenant.id);
  }

  async switch(tenantId: string): Promise<SessionUser> {
    await this.requireMembership(tenantId);
    return this.activate(tenantId);
  }

  /**
   * Leaves a household — the current one or another.
   *
   * Two refusals, for the same reason: leave behind neither an account without a
   * household nor a household without an owner. One would make signing back in
   * impossible, the other would make the household unmanageable.
   */
  async leave(tenantId: string): Promise<SessionUser> {
    const userId = RequestContextStorage.requireUserId();
    const membership = await this.requireMembership(tenantId);

    const remaining = await this.prisma.system.membership.findMany({
      where: { userId, tenantId: { not: tenantId } },
      orderBy: { joinedAt: 'asc' },
      select: { tenantId: true },
    });

    const fallback = remaining[0];

    if (!fallback) {
      throw LedgerErrors.conflict(
        'This is the only household you belong to: create another one before leaving it.',
      );
    }

    if (membership.role === 'OWNER' && (await this.ownerCount(tenantId)) <= 1) {
      throw LedgerErrors.conflict('You are its last owner: appoint someone else before leaving.');
    }

    await this.prisma.system.membership.delete({ where: { id: membership.id } });
    this.logger.log(`${userId} left household ${tenantId}.`);

    const active = RequestContextStorage.get()?.tenantId;
    return active === tenantId
      ? this.activate(fallback.tenantId)
      : this.describe(active ?? fallback.tenantId);
  }

  /** Sets the household on the session *and* on the current request, then describes it. */
  private async activate(tenantId: string): Promise<SessionUser> {
    const context = RequestContextStorage.get();

    if (context?.sessionId) {
      await this.sessions.setTenant(context.sessionId, tenantId);
    }

    // The context still carries the previous household: without this update, any write
    // made later in the same request would land there.
    RequestContextStorage.patch({ tenantId });

    return this.describe(tenantId);
  }

  private describe(tenantId: string): Promise<SessionUser> {
    const context = RequestContextStorage.get();

    if (!context?.userId || !context.authMethod) {
      throw LedgerErrors.unauthorized();
    }

    return this.provisioning.describeSession(context.userId, tenantId, context.authMethod);
  }

  private async requireMembership(tenantId: string) {
    const userId = RequestContextStorage.requireUserId();
    const membership = await this.prisma.system.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
    });

    if (!membership) {
      throw LedgerErrors.forbidden('You do not belong to this household.');
    }

    return membership;
  }

  private ownerCount(tenantId: string): Promise<number> {
    return this.prisma.system.membership.count({ where: { tenantId, role: 'OWNER' } });
  }

  /**
   * Readable identifier derived from the name, unique by construction.
   *
   * The slug is used by OIDC groups (`open-wallet-tenant-<slug>`) and the command line:
   * two households with the same name must remain distinguishable, hence the numeric
   * suffix rather than a refusal that would force a rename.
   */
  private async uniqueSlug(name: string): Promise<string> {
    const base = HouseholdsService.slugify(name);

    for (let attempt = 1; ; attempt += 1) {
      const candidate = attempt === 1 ? base : `${base}-${attempt}`;
      const taken = await this.prisma.system.tenant.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });

      if (!taken) {
        return candidate;
      }
    }
  }

  private static slugify(name: string): string {
    const slug = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);

    return slug.length > 0 ? slug : 'household';
  }
}
