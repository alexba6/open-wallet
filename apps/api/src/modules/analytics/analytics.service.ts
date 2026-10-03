import { Injectable } from '@nestjs/common';
import type {
  AccountBalancePoint,
  CashFlow,
  CashFlowCrumb,
  CashFlowLink,
  CashFlowNode,
  CategorySpending,
  CategoryTotal,
  MonthlySpending,
  NetWorthPoint,
  NetWorthSummary,
} from '@open-wallet/contracts';
import { fromIsoDate, toCents, toIsoDate } from '../../shared/mapping/cents.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

const COUNTED_STATUSES = ['POSTED', 'PENDING'] as const;

/**
 * Identifiers of the synthetic nodes of the flow diagram.
 *
 * Prefixed so that no collision with an account UUID is possible.
 */
const PIVOT = 'flow:income';
const SAVINGS = 'flow:savings';
const DRAWDOWN = 'flow:drawdown';
const UNALLOCATED = 'flow:unallocated';

interface CategoryAccount {
  id: string;
  parentId: string | null;
  name: string;
  icon: string | null;
  color: string | null;
}

/** See {@link AnalyticsService.categoryTree}. */
interface CategoryTree {
  byId: Map<string, CategoryAccount>;
  children: Map<string, string[]>;
  /** Accounts without a parent: the top-level categories. */
  roots: string[];
  /** Amount recorded on this exact account. */
  own: Map<string, number>;
  /** This account plus all its descendants. */
  subtree: Map<string, number>;
  /** Entries recorded on this exact account. */
  ownCount: Map<string, number>;
  /** This account plus all its descendants. */
  subtreeCount: Map<string, number>;
}

function addDays(date: Date, count: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + count);
  return next;
}

function today(): Date {
  return fromIsoDate(toIsoDate(new Date()));
}

interface NetWorthSnapshotRow {
  onDate: Date;
  assetsCents: bigint;
  liabilitiesCents: bigint;
  netCents: bigint;
}

/**
 * Reads the snapshot cache for the curves, computes the rest on the fly.
 *
 * The distinction is not arbitrary: a curve needs one value per day over a whole period
 * — exactly what the cache exists to serve quickly. A "this month" breakdown only
 * queries a handful of weeks of entries; computing it on the fly stays instant and
 * avoids maintaining a second cache for a question that changes shape with every
 * filter.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(): Promise<NetWorthSummary> {
    const latest = await this.prisma.client.netWorthSnapshot.findFirst({
      orderBy: { onDate: 'desc' },
    });

    const current = latest
      ? this.toNetWorthPoint(latest)
      : { onDate: toIsoDate(today()), assetsCents: 0, liabilitiesCents: 0, netCents: 0 };

    const thirtyDaysAgo = addDays(today(), -30);
    const past = await this.prisma.client.netWorthSnapshot.findFirst({
      where: { onDate: thirtyDaysAgo },
    });

    const monthStart = fromIsoDate(`${toIsoDate(today()).slice(0, 7)}-01`);
    const monthEntries = await this.prisma.client.ledgerEntry.groupBy({
      by: ['accountId'],
      where: {
        bookedAt: { gte: monthStart },
        transaction: { status: { in: [...COUNTED_STATUSES] }, deletedAt: null },
        account: { kind: { in: ['EXPENSE', 'INCOME'] } },
      },
      _sum: { amountCents: true },
    });

    let spentThisMonthCents = 0;
    let incomeThisMonthCents = 0;
    if (monthEntries.length > 0) {
      const accounts = await this.prisma.client.account.findMany({
        where: { id: { in: monthEntries.map((row) => row.accountId) } },
        select: { id: true, kind: true },
      });
      const kindById = new Map(accounts.map((account) => [account.id, account.kind]));

      for (const row of monthEntries) {
        const cents = toCents(row._sum.amountCents);
        if (kindById.get(row.accountId) === 'EXPENSE') {
          spentThisMonthCents += cents;
        } else if (kindById.get(row.accountId) === 'INCOME') {
          incomeThisMonthCents += -cents;
        }
      }
    }

    return {
      current,
      netCents30dAgo: past ? toCents(past.netCents) : null,
      spentThisMonthCents,
      incomeThisMonthCents,
    };
  }

  async netWorth(range: { from?: string; to?: string }): Promise<NetWorthPoint[]> {
    const to = range.to ? fromIsoDate(range.to) : today();
    const from = range.from ? fromIsoDate(range.from) : addDays(to, -365);

    const rows = await this.prisma.client.netWorthSnapshot.findMany({
      where: { onDate: { gte: from, lte: to } },
      orderBy: { onDate: 'asc' },
    });

    return rows.map((row) => this.toNetWorthPoint(row));
  }

  async accountBalance(input: {
    accountId: string;
    from?: string;
    to?: string;
  }): Promise<AccountBalancePoint[]> {
    const account = await this.prisma.client.account.findFirst({
      where: { id: input.accountId },
    });
    if (!account) {
      throw LedgerErrors.notFound(`Account ${input.accountId} not found`);
    }

    const to = input.to ? fromIsoDate(input.to) : today();
    const from = input.from ? fromIsoDate(input.from) : addDays(to, -365);

    const rows = await this.prisma.client.accountBalanceSnapshot.findMany({
      where: { accountId: input.accountId, onDate: { gte: from, lte: to } },
      orderBy: { onDate: 'asc' },
    });

    return rows.map((row) => ({
      onDate: toIsoDate(row.onDate),
      balanceCents: toCents(row.balanceCents),
    }));
  }

  async spendingByCategory(range: { from?: string; to?: string }): Promise<CategorySpending[]> {
    const { from, to } = this.resolveRange(range);
    return this.topLevelTotals('EXPENSE', from, to);
  }

  /**
   * What each category weighs over the period, expenses and income together.
   *
   * Zero rows are returned like the others: the categories screen shows the whole tree,
   * and a category with no activity is precisely the information one comes to find
   * there. Filtering belongs to {@link topLevelTotals}, which feeds a chart where an
   * empty sector has nothing to draw.
   */
  async categoryTotals(range: { from?: string; to?: string }): Promise<CategoryTotal[]> {
    const { from, to } = this.resolveRange(range);
    const trees = await Promise.all([
      this.categoryTree('EXPENSE', from, to),
      this.categoryTree('INCOME', from, to),
    ]);

    return trees.flatMap((tree) =>
      [...tree.byId.keys()].map((categoryId) => ({
        categoryId,
        ownCents: tree.own.get(categoryId) ?? 0,
        subtreeCents: tree.subtree.get(categoryId) ?? 0,
        ownCount: tree.ownCount.get(categoryId) ?? 0,
        subtreeCount: tree.subtreeCount.get(categoryId) ?? 0,
      })),
    );
  }

  /**
   * Income sources on the left, pivot in the centre, spending categories and savings on
   * the right.
   *
   * The pivot is not decorative: no entry links a salary to a particular spending
   * category, and there is no honest way to make one up. So everything converges on
   * "Income" before leaving again.
   *
   * Savings are the remainder — income minus expenses — and not the sum of transfers to
   * savings accounts: a transfer proves nothing, it may come back next month. When the
   * remainder is negative, the household has dipped into its savings: it then switches
   * to the sources side, otherwise the diagram would not balance.
   */
  async cashFlow(input: { from?: string; to?: string; rootId?: string }): Promise<CashFlow> {
    const { from, to } = this.resolveRange(input);
    return input.rootId
      ? this.cashFlowWithin(input.rootId, from, to)
      : this.cashFlowOverview(from, to);
  }

  private async cashFlowOverview(from: Date, to: Date): Promise<CashFlow> {
    const [incomeTree, expenseTree] = await Promise.all([
      this.categoryTree('INCOME', from, to),
      this.categoryTree('EXPENSE', from, to),
    ]);

    // A ribbon has no negative thickness: a category with a negative net — more
    // refunded than spent — has nothing to draw and leaves the diagram.
    const incomes = this.branches(incomeTree, incomeTree.roots);
    const expenses = this.branches(expenseTree, expenseTree.roots);

    const incomeCents = incomes.reduce((total, row) => total + row.amountCents, 0);
    const expenseCents = expenses.reduce((total, row) => total + row.amountCents, 0);
    const savingsCents = incomeCents - expenseCents;

    const nodes: CashFlowNode[] = [];
    const links: CashFlowLink[] = [];

    for (const row of incomes) {
      nodes.push({ ...row, group: 'income' });
      links.push({ source: row.id, target: PIVOT, amountCents: row.amountCents });
    }

    if (savingsCents < 0) {
      nodes.push({
        id: DRAWDOWN,
        label: 'Drawn from savings',
        group: 'savings',
        amountCents: -savingsCents,
        color: null,
        hasChildren: false,
      });
      links.push({ source: DRAWDOWN, target: PIVOT, amountCents: -savingsCents });
    }

    nodes.push({
      id: PIVOT,
      label: 'Income',
      group: 'pivot',
      amountCents: Math.max(incomeCents, expenseCents),
      color: null,
      hasChildren: false,
    });

    for (const row of expenses) {
      nodes.push({ ...row, group: 'expense' });
      links.push({ source: PIVOT, target: row.id, amountCents: row.amountCents });
    }

    if (savingsCents > 0) {
      nodes.push({
        id: SAVINGS,
        label: 'Savings',
        group: 'savings',
        amountCents: savingsCents,
        color: null,
        hasChildren: false,
      });
      links.push({ source: PIVOT, target: SAVINGS, amountCents: savingsCents });
    }

    return { nodes, links, trail: [], summary: { incomeCents, expenseCents, savingsCents } };
  }

  /**
   * The same diagram, recentred on one category: it becomes the pivot and its
   * subcategories fill the right-hand column.
   *
   * Whatever was recorded directly on the parent — groceries filed under "Food" with no
   * further detail — shows up as "Unallocated" rather than being spread pro rata over
   * the children: that would be exactly the made-up attribution the pivot node exists
   * to refuse. The sum of the ribbons therefore always equals the parent's total, and
   * the gap is visible.
   */
  private async cashFlowWithin(rootId: string, from: Date, to: Date): Promise<CashFlow> {
    const root = await this.prisma.client.account.findFirst({ where: { id: rootId } });
    if (!root) {
      throw LedgerErrors.notFound(`Category ${rootId} not found`);
    }
    if (root.kind !== 'EXPENSE' && root.kind !== 'INCOME') {
      throw LedgerErrors.conflict('Only spending categories and income sources can be expanded.');
    }

    const tree = await this.categoryTree(root.kind, from, to);
    const children = this.branches(tree, tree.children.get(rootId) ?? []);
    const unallocated = tree.own.get(rootId) ?? 0;

    const group = root.kind === 'INCOME' ? 'income' : 'expense';
    const nodes: CashFlowNode[] = [];
    const links: CashFlowLink[] = [];

    for (const row of children) {
      nodes.push({ ...row, group });
      links.push({ source: rootId, target: row.id, amountCents: row.amountCents });
    }

    if (unallocated > 0) {
      nodes.push({
        id: UNALLOCATED,
        label: 'Unallocated',
        group,
        amountCents: unallocated,
        // The remainder belongs to the parent category: it wears its colour.
        color: root.color,
        hasChildren: false,
      });
      links.push({ source: rootId, target: UNALLOCATED, amountCents: unallocated });
    }

    // The pivot weighs exactly what leaves it: children with a negative balance have
    // been dropped, so its tree total would no longer match the ribbons.
    const pivotCents = links.reduce((total, link) => total + link.amountCents, 0);
    nodes.push({
      id: rootId,
      label: root.name,
      group: 'pivot',
      amountCents: pivotCents,
      color: root.color,
      hasChildren: true,
    });

    return { nodes, links, trail: this.trailTo(tree, rootId), summary: null };
  }

  /** The branches of a column, positive only, from largest to thinnest. */
  private branches(
    tree: CategoryTree,
    ids: readonly string[],
  ): {
    id: string;
    label: string;
    amountCents: number;
    color: string | null;
    hasChildren: boolean;
  }[] {
    return ids
      .map((id) => ({
        id,
        label: tree.byId.get(id)?.name ?? 'Deleted account',
        amountCents: tree.subtree.get(id) ?? 0,
        color: tree.byId.get(id)?.color ?? null,
        hasChildren: (tree.children.get(id)?.length ?? 0) > 0,
      }))
      .filter((row) => row.amountCents > 0)
      .sort((a, b) => b.amountCents - a.amountCents);
  }

  /** From the highest ancestor down to the displayed category, included. */
  private trailTo(tree: CategoryTree, id: string): CashFlowCrumb[] {
    const crumbs: CashFlowCrumb[] = [];
    let current: string | undefined = id;
    for (let hop = 0; current && hop <= tree.byId.size; hop++) {
      const account = tree.byId.get(current);
      if (!account) {
        break;
      }
      crumbs.unshift({ id: account.id, label: account.name });
      current = account.parentId && tree.byId.has(account.parentId) ? account.parentId : undefined;
    }
    return crumbs;
  }

  /**
   * Defaults to the current month. A breakdown without a period always means "this
   * month".
   */
  private resolveRange(range: { from?: string; to?: string }): { from: Date; to: Date } {
    const to = range.to ? fromIsoDate(range.to) : today();
    return {
      to,
      from: range.from ? fromIsoDate(range.from) : fromIsoDate(`${toIsoDate(to).slice(0, 7)}-01`),
    };
  }

  /**
   * Totals per top-level account, as positive amounts.
   *
   * `INCOME` accounts carry credit balances, hence negative ones: the sign is flipped
   * in {@link categoryTree} so the caller handles amounts received, not accounting
   * conventions.
   */
  private async topLevelTotals(
    kind: 'EXPENSE' | 'INCOME',
    from: Date,
    to: Date,
  ): Promise<CategorySpending[]> {
    const tree = await this.categoryTree(kind, from, to);

    return tree.roots
      .map((id) => {
        const account = tree.byId.get(id);
        return {
          categoryId: id,
          name: account?.name ?? 'Deleted account',
          icon: account?.icon ?? null,
          color: account?.color ?? null,
          amountCents: tree.subtree.get(id) ?? 0,
        };
      })
      .filter((row) => row.amountCents !== 0)
      .sort((a, b) => b.amountCents - a.amountCents);
  }

  /**
   * The category tree of a `kind`, with what each node weighs.
   *
   * Two totals per account, and the whole expansion rests on the distinction: `own` is
   * what was recorded on this exact account, `subtree` adds all its descendants. A
   * top-level category is worth its `subtree`; its "Unallocated" part is worth its
   * `own`.
   *
   * The default chart of accounts only has two levels, but nothing enforces it: neither
   * the schema — `parentId` is a self-relation with no depth constraint — nor
   * `AccountsService.create`, which accepts any account of the same `kind` as a parent.
   * The rollup therefore climbs the whole chain, and the counter bounds the loop: a
   * cycle in the database is supposed to be impossible, but a display aggregation is
   * not the place to find out by hanging the server.
   */
  private async categoryTree(
    kind: 'EXPENSE' | 'INCOME',
    from: Date,
    to: Date,
  ): Promise<CategoryTree> {
    const accounts = await this.prisma.client.account.findMany({
      where: { kind },
      select: { id: true, parentId: true, name: true, icon: true, color: true },
    });
    const byId = new Map(accounts.map((account) => [account.id, account]));

    const children = new Map<string, string[]>();
    const roots: string[] = [];
    for (const account of accounts) {
      const parentId = account.parentId && byId.has(account.parentId) ? account.parentId : null;
      if (!parentId) {
        roots.push(account.id);
        continue;
      }
      const siblings = children.get(parentId);
      if (siblings) {
        siblings.push(account.id);
      } else {
        children.set(parentId, [account.id]);
      }
    }

    const rows = await this.prisma.client.ledgerEntry.groupBy({
      by: ['accountId'],
      where: {
        bookedAt: { gte: from, lte: to },
        account: { kind },
        transaction: { status: { in: [...COUNTED_STATUSES] }, deletedAt: null },
      },
      _sum: { amountCents: true },
      _count: { _all: true },
    });

    const sign = kind === 'INCOME' ? -1 : 1;
    const own = new Map<string, number>();
    const ownCount = new Map<string, number>();
    for (const row of rows) {
      own.set(row.accountId, sign * toCents(row._sum.amountCents));
      ownCount.set(row.accountId, row._count._all);
    }

    const subtree = new Map<string, number>();
    const subtreeCount = new Map<string, number>();
    for (const [id, amountCents] of own) {
      const count = ownCount.get(id) ?? 0;
      let current: string | undefined = id;
      for (let hop = 0; current && hop <= byId.size; hop++) {
        subtree.set(current, (subtree.get(current) ?? 0) + amountCents);
        subtreeCount.set(current, (subtreeCount.get(current) ?? 0) + count);
        const parentId: string | null = byId.get(current)?.parentId ?? null;
        current = parentId && byId.has(parentId) ? parentId : undefined;
      }
    }

    return { byId, children, roots, own, subtree, ownCount, subtreeCount };
  }

  async spendingMonthly(months: number): Promise<MonthlySpending[]> {
    const to = today();
    const from = fromIsoDate(`${toIsoDate(addDays(to, -30 * months)).slice(0, 7)}-01`);

    const entries = await this.prisma.client.ledgerEntry.findMany({
      where: {
        bookedAt: { gte: from, lte: to },
        account: { kind: { in: ['EXPENSE', 'INCOME'] } },
        transaction: { status: { in: [...COUNTED_STATUSES] }, deletedAt: null },
      },
      select: { bookedAt: true, amountCents: true, account: { select: { kind: true } } },
    });

    const buckets = new Map<string, { spentCents: number; incomeCents: number }>();
    const cursor = new Date(`${toIsoDate(to).slice(0, 7)}-01T00:00:00.000Z`);
    for (let i = 0; i < months; i++) {
      const key = toIsoDate(cursor).slice(0, 7);
      buckets.set(key, { spentCents: 0, incomeCents: 0 });
      cursor.setUTCMonth(cursor.getUTCMonth() - 1);
    }

    for (const entry of entries) {
      const key = toIsoDate(entry.bookedAt).slice(0, 7);
      const bucket = buckets.get(key);
      if (!bucket) {
        continue;
      }
      const cents = toCents(entry.amountCents);
      if (entry.account.kind === 'EXPENSE') {
        bucket.spentCents += cents;
      } else {
        bucket.incomeCents += -cents;
      }
    }

    return [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, totals]) => ({ month, ...totals }));
  }

  private toNetWorthPoint(row: NetWorthSnapshotRow): NetWorthPoint {
    return {
      onDate: toIsoDate(row.onDate),
      assetsCents: toCents(row.assetsCents),
      liabilitiesCents: toCents(row.liabilitiesCents),
      netCents: toCents(row.netCents),
    };
  }
}
