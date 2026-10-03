import { Injectable, Logger } from '@nestjs/common';
import type { AuthMethod, MembershipRole, SessionUser } from '@open-wallet/contracts';
import { seedChartOfAccounts } from '@open-wallet/db';
import { PrismaService } from '../prisma/prisma.service.js';
import { normalizeEmail } from './credentials.service.js';
import type { OidcIdentity } from './oidc.service.js';

/** Prefix of the OIDC provider groups that attach a user to a household. */
const TENANT_GROUP_PREFIX = 'open-wallet-tenant-';

export class NoTenantError extends Error {
  constructor(email: string) {
    super(
      `${email} does not belong to any household. Add the user to the group ` +
        `"${TENANT_GROUP_PREFIX}<slug>" at the OIDC provider, or create ` +
        'a local access for them: pnpm --filter @open-wallet/api user:set --tenant <slug>.',
    );
    this.name = 'NoTenantError';
  }
}

/**
 * Attachment of an account to its household, whatever the entry door.
 *
 * "Just in time" provisioning only concerns OIDC: there the provider is the source of
 * identity, and the `sub` its immutable key — the email may change. A local account,
 * conversely, already exists before its first sign-in (someone had to set its
 * password); there is then only a household to find, not an account to create.
 */
@Injectable()
export class ProvisioningService {
  private readonly logger = new Logger(ProvisioningService.name);

  constructor(private readonly prisma: PrismaService) {}

  async provision(identity: OidcIdentity): Promise<{ userId: string; tenantId: string }> {
    const user = await this.upsertUser(identity);
    await this.joinGroupTenants(user.id, identity.groups);
    const tenantId = await this.resolveTenant(user.id, user.email);

    return { userId: user.id, tenantId };
  }

  /**
   * Default household of an already existing account — the local sign-in path, which
   * has neither groups nor provisioning to do.
   */
  async resolveTenant(userId: string, email: string): Promise<string> {
    const membership = await this.prisma.system.membership.findFirst({
      where: { userId },
      orderBy: { joinedAt: 'asc' },
    });

    if (!membership) {
      throw new NoTenantError(email);
    }

    return membership.tenantId;
  }

  private async upsertUser(identity: OidcIdentity) {
    const email = normalizeEmail(identity.email);

    const existing = await this.prisma.system.user.findUnique({
      where: { oidcSub: identity.sub },
    });

    if (existing) {
      return this.prisma.system.user.update({
        where: { id: existing.id },
        data: {
          email,
          displayName: identity.displayName ?? existing.displayName,
          avatarUrl: identity.avatarUrl ?? existing.avatarUrl,
          locale: identity.locale ?? existing.locale,
          lastLoginAt: new Date(),
        },
      });
    }

    // An account created before its first pass through SSO — invitation, or local
    // access set by hand — is attached by email, once, then identified by its `sub`.
    // Its password, if any, stays valid: both methods now live on the same row.
    const byEmail = await this.prisma.system.user.findUnique({ where: { email } });

    if (byEmail) {
      this.logger.log(`Attaching account ${email} to its OIDC identity.`);
      return this.prisma.system.user.update({
        where: { id: byEmail.id },
        data: { oidcSub: identity.sub, lastLoginAt: new Date() },
      });
    }

    this.logger.log(`Creating account ${email} (JIT provisioning).`);
    return this.prisma.system.user.create({
      data: {
        oidcSub: identity.sub,
        email,
        displayName: identity.displayName,
        avatarUrl: identity.avatarUrl,
        locale: identity.locale ?? 'en-GB',
        lastLoginAt: new Date(),
      },
    });
  }

  /**
   * Creates on demand the households carried by the OIDC groups, and enrols the user in
   * them.
   */
  private async joinGroupTenants(userId: string, groups: string[]): Promise<void> {
    const slugs = groups
      .filter((group) => group.startsWith(TENANT_GROUP_PREFIX))
      .map((group) => group.slice(TENANT_GROUP_PREFIX.length))
      .filter((slug) => slug.length > 0);

    for (const slug of slugs) {
      const existing = await this.prisma.system.tenant.findUnique({ where: { slug } });

      const tenant =
        existing ??
        (await this.prisma.system.tenant.create({
          data: { slug, name: ProvisioningService.humanize(slug) },
        }));

      if (!existing) {
        // A household without a chart of accounts cannot record any expense: better to
        // install it on creation than wait for a manual seed.
        const { created } = await seedChartOfAccounts(this.prisma.system, tenant.id);
        this.logger.log(`Household "${slug}" created with ${created} default accounts.`);
      }

      await this.prisma.system.membership.upsert({
        where: { tenantId_userId: { tenantId: tenant.id, userId } },
        update: {},
        // The first one to arrive in a new household becomes its owner.
        create: {
          tenantId: tenant.id,
          userId,
          role: (await this.isFirstMember(tenant.id)) ? 'OWNER' : 'MEMBER',
        },
      });
    }
  }

  private async isFirstMember(tenantId: string): Promise<boolean> {
    return (await this.prisma.system.membership.count({ where: { tenantId } })) === 0;
  }

  /** `smith-home` → `Smith home`. Can be renamed later from the settings. */
  private static humanize(slug: string): string {
    const spaced = slug.replace(/[-_]+/g, ' ').trim();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
  }

  /** Timestamps the sign-in, whatever its method. */
  async touchLogin(userId: string): Promise<void> {
    await this.prisma.system.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date() },
    });
  }

  /** View of the session as exposed by the contract. */
  async describeSession(
    userId: string,
    activeTenantId: string,
    authMethod: AuthMethod,
  ): Promise<SessionUser> {
    const user = await this.prisma.system.user.findUniqueOrThrow({
      where: { id: userId },
      include: { memberships: { include: { tenant: true }, orderBy: { joinedAt: 'asc' } } },
    });

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      locale: user.locale,
      activeTenantId,
      authMethod,
      hasPassword: user.passwordHash !== null,
      hasOidc: user.oidcSub !== null,
      tenants: user.memberships.map((membership) => ({
        id: membership.tenant.id,
        name: membership.tenant.name,
        slug: membership.tenant.slug,
        role: membership.role as MembershipRole,
      })),
    };
  }
}
