import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { seedChartOfAccounts } from '@open-wallet/db';
import { AppModule } from '../app.module.js';
import { CredentialsService } from '../shared/auth/credentials.service.js';
import { PasswordService } from '../shared/auth/password.service.js';
import { SessionService } from '../shared/auth/session.service.js';
import { PrismaService } from '../shared/prisma/prisma.service.js';

/**
 * Creation and upkeep of local accesses, from the command line.
 *
 * There is deliberately no sign-up page: a self-hosted net worth tracker has no public
 * to welcome, and an open door on the Internet would end up serving someone else.
 * Accounts are created here, by the administrator of the instance.
 *
 *    pnpm --filter @open-wallet/api user:set -- --email me@example.com --tenant home
 *    pnpm --filter @open-wallet/api user:set -- --email me@example.com --password '…'
 *    pnpm --filter @open-wallet/api user:set -- --email me@example.com --role ADMIN
 *    pnpm --filter @open-wallet/api user:set -- --email me@example.com --revoke-sessions
 *    pnpm --filter @open-wallet/api user:list
 *
 * These shortcuts compile the API before running the script. On an already built image
 * (Docker, production), call the result directly:
 *
 *    node dist/scripts/manage-user.js --email me@example.com --tenant home
 *
 * Going through `nest build` is not an affectation: esbuild, which powers direct
 * TypeScript runners, ignores `emitDecoratorMetadata` — without it, Nest's dependency
 * injection arrives empty and nothing starts.
 *
 * Without `--password`, a password is drawn at random and displayed once: it is the
 * only moment it exists in clear text, and it avoids making up a weak one or leaving it
 * in the shell history.
 */

const ROLES = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
type Role = (typeof ROLES)[number];

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index === -1 ? undefined : process.argv[index + 1];
  return value?.startsWith('--') ? undefined : value;
}

function has(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

/** 24 bytes in base64url: ~144 bits, out of reach of an offline attack. */
function generatePassword(): string {
  return randomBytes(18).toString('base64url');
}

function humanize(slug: string): string {
  const spaced = slug.replace(/[-_]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

async function main(): Promise<void> {
  // `createApplicationContext` mounts the providers without opening an HTTP port: the
  // script reuses exactly the API's services — same argon2 parameters, same address
  // normalization — instead of reimplementing them.
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });

  try {
    const prisma = app.get(PrismaService);
    const credentials = app.get(CredentialsService);
    const passwords = app.get(PasswordService);
    const sessions = app.get(SessionService);

    if (has('list') || process.argv.includes('list')) {
      const users = await prisma.system.user.findMany({
        include: { memberships: { include: { tenant: true } } },
        orderBy: { createdAt: 'asc' },
      });

      if (users.length === 0) {
        console.log('No account. Create one with --email … --tenant …');
        return;
      }

      for (const user of users) {
        const methods = [user.passwordHash && 'password', user.oidcSub && 'OIDC']
          .filter(Boolean)
          .join(' + ');
        const households = user.memberships.map((m) => `${m.tenant.slug}:${m.role}`).join(', ');
        console.log(
          `${user.email.padEnd(34)} ${(methods || '—').padEnd(24)} ${households || '(no household)'}`,
        );
      }
      return;
    }

    const email = flag('email')?.trim().toLowerCase();
    if (!email) {
      throw new Error(
        'Usage: user:set -- --email <address> [--tenant <slug>] [--role OWNER|ADMIN|MEMBER|VIEWER] [--password <secret>] [--name "…"] [--revoke-sessions]',
      );
    }

    const role = flag('role')?.toUpperCase() as Role | undefined;
    if (role && !ROLES.includes(role)) {
      throw new Error(`Unknown role "${role}" — expected: ${ROLES.join(', ')}.`);
    }

    const existing = await prisma.system.user.findUnique({ where: { email } });
    const explicitPassword = flag('password');

    // An account must always have at least one sign-in method — the database checks it.
    // On creation, one is therefore set, drawn at random if need be.
    const generated = !existing && !explicitPassword ? generatePassword() : undefined;

    const user =
      existing ??
      (await prisma.system.user.create({
        data: {
          email,
          displayName: flag('name') ?? null,
          // Temporary digest: `resetPassword` replaces it right after, putting the
          // secret through the strength policy. The column cannot stay null in the
          // meantime (`users_has_credential` constraint).
          passwordHash: await passwords.hash(generatePassword()),
          passwordUpdatedAt: new Date(),
        },
      }));

    const name = flag('name');
    if (existing && name) {
      await prisma.system.user.update({ where: { id: user.id }, data: { displayName: name } });
    }

    const password = explicitPassword ?? generated;
    if (password) {
      await credentials.resetPassword(user.id, password);
    }

    const slug = flag('tenant');
    if (slug) {
      const tenant =
        (await prisma.system.tenant.findUnique({ where: { slug } })) ??
        (await prisma.system.tenant.create({ data: { slug, name: humanize(slug) } }));

      const { created } = await seedChartOfAccounts(prisma.system, tenant.id);
      if (created > 0) {
        console.log(`Household "${slug}": ${created} default accounts installed.`);
      }

      const members = await prisma.system.membership.count({ where: { tenantId: tenant.id } });

      await prisma.system.membership.upsert({
        where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
        update: role ? { role } : {},
        create: {
          tenantId: tenant.id,
          userId: user.id,
          role: role ?? (members === 0 ? 'OWNER' : 'MEMBER'),
        },
      });

      console.log(`${email} is a member of household "${slug}".`);
    } else if (role) {
      throw new Error('--role only applies with --tenant: the role is held in the household.');
    }

    if (has('revoke-sessions')) {
      const revoked = await sessions.destroyAllForUser(user.id);
      console.log(`${revoked} session(s) revoked.`);
    }

    console.log(existing ? `Account ${email} updated.` : `Account ${email} created.`);

    if (generated) {
      console.log(`\n  Password: ${generated}`);
      console.log(
        '  It will not be shown again — write it down now, and change it after signing in.\n',
      );
    }
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
