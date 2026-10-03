import { Injectable } from '@nestjs/common';
import type {
  Budget,
  BudgetLineInput,
  BudgetPeriod,
  CreateBudget,
  UpdateBudget,
} from '@open-wallet/contracts';
import { computeBudgetProgress } from '@open-wallet/domain';
import type { z } from 'zod';
import { fromIsoDate, toCents, toIsoDate } from '../../shared/mapping/cents.js';
import { LedgerErrors } from '../../shared/orpc/errors.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

type LineInput = z.infer<typeof BudgetLineInput>;

const COUNTED_STATUSES = ['POSTED', 'PENDING'] as const;

/** Last day of the month/quarter/year containing `date`, in UTC. */
function periodWindow(period: BudgetPeriod, startsOn: Date, date: Date): { from: Date; to: Date } {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();

  let from: Date;
  let to: Date;

  if (period === 'MONTHLY') {
    from = new Date(Date.UTC(y, m, 1));
    to = new Date(Date.UTC(y, m + 1, 0));
  } else if (period === 'QUARTERLY') {
    const quarterStart = Math.floor(m / 3) * 3;
    from = new Date(Date.UTC(y, quarterStart, 1));
    to = new Date(Date.UTC(y, quarterStart + 3, 0));
  } else {
    from = new Date(Date.UTC(y, 0, 1));
    to = new Date(Date.UTC(y, 11, 31));
  }

  // A budget created mid-month must not count expenses from before its creation, even
  // though the calendar goes back to the 1st.
  return { from: from < startsOn ? startsOn : from, to };
}

/** The period right before `currentFrom` — `null` if the budget did not exist yet. */
function previousPeriodWindow(
  period: BudgetPeriod,
  startsOn: Date,
  currentFrom: Date,
): { from: Date; to: Date } | null {
  const dayBefore = new Date(currentFrom);
  dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);

  if (dayBefore < startsOn) {
    return null;
  }

  return periodWindow(period, startsOn, dayBefore);
}

@Injectable()
export class BudgetsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(includeInactive: boolean): Promise<Budget[]> {
    const budgets = await this.prisma.client.budget.findMany({
      where: includeInactive ? {} : { isActive: true },
      include: { lines: { include: { account: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return Promise.all(budgets.map((budget) => this.toDto(budget)));
  }

  async get(id: string): Promise<Budget> {
    const budget = await this.prisma.client.budget.findFirst({
      where: { id },
      include: { lines: { include: { account: true } } },
    });

    if (!budget) {
      throw LedgerErrors.notFound(`Budget ${id} not found`);
    }

    return this.toDto(budget);
  }

  async create(input: z.infer<typeof CreateBudget>): Promise<Budget> {
    await this.assertValidLines(input.lines);

    const created = await this.prisma.client.budget.create({
      data: {
        tenantId: this.prisma.tenantId,
        name: input.name,
        period: input.period,
        startsOn: fromIsoDate(input.startsOn),
        lines: {
          create: input.lines.map((line) => ({
            accountId: line.accountId,
            amountCents: BigInt(line.amountCents),
            rollover: line.rollover,
          })),
        },
      },
      include: { lines: { include: { account: true } } },
    });

    return this.toDto(created);
  }

  async update(input: z.infer<typeof UpdateBudget> & { id: string }): Promise<Budget> {
    const existing = await this.prisma.client.budget.findFirst({ where: { id: input.id } });
    if (!existing) {
      throw LedgerErrors.notFound(`Budget ${input.id} not found`);
    }

    if (input.lines) {
      await this.assertValidLines(input.lines);
    }

    await this.prisma.client.$transaction(async (tx) => {
      await tx.budget.update({
        where: { id: input.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });

      if (input.lines) {
        await tx.budgetLine.deleteMany({ where: { budgetId: input.id } });
        await tx.budgetLine.createMany({
          data: input.lines.map((line) => ({
            budgetId: input.id,
            accountId: line.accountId,
            amountCents: BigInt(line.amountCents),
            rollover: line.rollover,
          })),
        });
      }
    });

    return this.get(input.id);
  }

  async remove(id: string): Promise<{ id: string }> {
    const existing = await this.prisma.client.budget.findFirst({ where: { id } });
    if (!existing) {
      throw LedgerErrors.notFound(`Budget ${id} not found`);
    }

    await this.prisma.client.budget.delete({ where: { id } });
    return { id };
  }

  private async assertValidLines(lines: readonly LineInput[]): Promise<void> {
    const accounts = await this.prisma.client.account.findMany({
      where: { id: { in: lines.map((line) => line.accountId) } },
      select: { id: true, kind: true },
    });
    const byId = new Map(accounts.map((account) => [account.id, account]));

    for (const line of lines) {
      const account = byId.get(line.accountId);
      if (!account) {
        throw LedgerErrors.notFound(`Account ${line.accountId} not found`);
      }
      if (account.kind !== 'EXPENSE' && account.kind !== 'INCOME') {
        throw LedgerErrors.conflict('A budget only covers categories, not real accounts.');
      }
    }
  }

  /**
   * Spent (or received, for an income target) over `[from, to]`, subtree included
   * through the materialized path — same principle as the category filter on
   * transactions.
   */
  private async spentInWindow(
    accountKind: string,
    accountPath: string,
    from: Date,
    to: Date,
  ): Promise<number> {
    const sum = await this.prisma.client.ledgerEntry.aggregate({
      where: {
        bookedAt: { gte: from, lte: to },
        account: { path: { startsWith: accountPath } },
        transaction: { status: { in: [...COUNTED_STATUSES] }, deletedAt: null },
      },
      _sum: { amountCents: true },
    });

    const raw = toCents(sum._sum.amountCents);
    // EXPENSE: entries are positive when spending. INCOME: negative when receiving —
    // flipped to show a positive amount received.
    return accountKind === 'INCOME' ? -raw : raw;
  }

  private async toDto(budget: {
    id: string;
    name: string;
    period: string;
    startsOn: Date;
    endsOn: Date | null;
    isActive: boolean;
    lines: {
      id: string;
      accountId: string;
      amountCents: bigint;
      rollover: boolean;
      account: { name: string; kind: string; path: string; color: string | null };
    }[];
  }): Promise<Budget> {
    const period = budget.period as BudgetPeriod;
    const startsOn = budget.startsOn;
    const today = fromIsoDate(toIsoDate(new Date()));
    const { from, to } = periodWindow(period, startsOn, today);
    const previous = previousPeriodWindow(period, startsOn, from);

    let totalBudgetedCents = 0;
    let totalSpentCents = 0;

    const lines = await Promise.all(
      budget.lines.map(async (line) => {
        const spentCents = await this.spentInWindow(line.account.kind, line.account.path, from, to);

        let effectiveAmount = toCents(line.amountCents);

        if (line.rollover && previous) {
          const previousSpent = await this.spentInWindow(
            line.account.kind,
            line.account.path,
            previous.from,
            previous.to,
          );
          // Only the unspent remainder rolls over — never an overrun, which would
          // otherwise become a silent debt on the following month.
          const unused = Math.max(0, effectiveAmount - previousSpent);
          effectiveAmount += unused;
        }

        const progress = computeBudgetProgress({
          amountCents: effectiveAmount,
          spentCents,
          periodFrom: toIsoDate(from),
          periodTo: toIsoDate(to),
          today: toIsoDate(today),
        });

        totalBudgetedCents += effectiveAmount;
        totalSpentCents += spentCents;

        return {
          id: line.id,
          accountId: line.accountId,
          accountName: line.account.name,
          accountColor: line.account.color,
          amountCents: effectiveAmount,
          rollover: line.rollover,
          spentCents,
          remainingCents: progress.remainingCents,
          percentUsed: progress.percentUsed,
          projectedCents: progress.projectedCents,
          status: progress.status,
        };
      }),
    );

    return {
      id: budget.id,
      name: budget.name,
      period,
      startsOn: toIsoDate(budget.startsOn),
      endsOn: budget.endsOn ? toIsoDate(budget.endsOn) : null,
      isActive: budget.isActive,
      currentPeriodFrom: toIsoDate(from),
      currentPeriodTo: toIsoDate(to),
      lines,
      totalBudgetedCents,
      totalSpentCents,
    };
  }
}
