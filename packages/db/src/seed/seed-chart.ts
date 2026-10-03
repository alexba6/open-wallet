import type { PrismaClient } from '../generated/prisma/client.js';
import { defaultChartOfAccounts } from './chart-of-accounts.js';

export interface SeedResult {
  created: number;
  skipped: number;
  /** Accounts already there that had no colour and have just received one. */
  recolored: number;
}

/**
 * Installs the default chart of accounts on a household.
 *
 * Idempotent: running it again creates nothing new and leaves alone the accounts
 * renamed or moved since. A household that already has categories keeps its own, whatever
 * they are: only missing system accounts are added to it. That is what allows calling it from `prisma db seed` as well
 * as from the creation of a household at first sign-in.
 *
 * Takes the system client: the function runs outside any request context, notably
 * during provisioning.
 */
export async function seedChartOfAccounts(
  prisma: PrismaClient,
  tenantId: string,
): Promise<SeedResult> {
  const rows = defaultChartOfAccounts();
  const idBySlug = new Map<string, string>();

  const existing = await prisma.account.findMany({
    where: { tenantId },
    select: { id: true, slug: true, kind: true, color: true },
  });
  const hasOwnCategories = existing.some(
    (account) => account.kind === 'EXPENSE' || account.kind === 'INCOME',
  );
  const colorlessBySlug = new Map<string, string>();
  for (const account of existing) {
    idBySlug.set(account.slug, account.id);
    if (account.color === null) {
      colorlessBySlug.set(account.slug, account.id);
    }
  }

  let created = 0;
  let recolored = 0;

  // Sequential, not in parallel: a child needs the identifier of its parent, which
  // always comes before it in the flattened list.
  for (const row of rows) {
    if (idBySlug.has(row.slug)) {
      // The shipped chart gained colours later on: a household seeded before would stay
      // grey forever if it were simply skipped. Only what has no colour is repainted —
      // a choice made by the user is never overwritten.
      const id = row.color === null ? undefined : colorlessBySlug.get(row.slug);
      if (id) {
        await prisma.account.update({ where: { id }, data: { color: row.color } });
        recolored += 1;
      }
      continue;
    }

    if (hasOwnCategories && !row.isSystem) {
      continue;
    }

    const account = await prisma.account.create({
      data: {
        tenantId,
        kind: row.kind,
        name: row.name,
        slug: row.slug,
        path: row.path,
        parentId: row.parentSlug ? (idBySlug.get(row.parentSlug) ?? null) : null,
        isSystem: row.isSystem,
        position: row.position,
        color: row.color,
      },
      select: { id: true, slug: true },
    });

    idBySlug.set(account.slug, account.id);
    created += 1;
  }

  return { created, skipped: rows.length - created, recolored };
}
