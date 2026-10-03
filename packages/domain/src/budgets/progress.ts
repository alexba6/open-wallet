import { assertCents } from '../money.js';

export interface BudgetProgressInput {
  /** Amount allocated for the period, rollover included. */
  amountCents: number;
  /** Already spent over the period, up to today. */
  spentCents: number;
  /** Bounds of the current period, inclusive. */
  periodFrom: string;
  periodTo: string;
  today: string;
}

export type BudgetStatus = 'on-track' | 'warning' | 'over';

export interface BudgetProgress {
  remainingCents: number;
  percentUsed: number;
  /**
   * Projection at a constant rate: what the current pace would give at the end of the
   * period.
   */
  projectedCents: number;
  status: BudgetStatus;
}

function daysBetween(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00.000Z`).getTime();
  const b = new Date(`${to}T00:00:00.000Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/**
 * Progress of a budget line: spent, remaining, end-of-period projection.
 *
 * The projection is a rule of three on elapsed days — not a model that would learn
 * spending habits. That is deliberate: a budget must stay readable at a glance, not be
 * a black box to take at its word.
 */
export function computeBudgetProgress(input: BudgetProgressInput): BudgetProgress {
  assertCents(input.amountCents);
  assertCents(input.spentCents);

  const remainingCents = input.amountCents - input.spentCents;
  const percentUsed = input.amountCents > 0 ? (input.spentCents / input.amountCents) * 100 : 0;

  const totalDays = Math.max(1, daysBetween(input.periodFrom, input.periodTo) + 1);
  const elapsedDays = Math.min(
    totalDays,
    Math.max(0, daysBetween(input.periodFrom, input.today) + 1),
  );

  // Period not started yet, or already over: nothing to project, the current spending
  // is the best information available.
  const projectedCents =
    elapsedDays <= 0 || input.today > input.periodTo
      ? input.spentCents
      : Math.round((input.spentCents / elapsedDays) * totalDays);

  let status: BudgetStatus = 'on-track';
  if (input.amountCents > 0) {
    if (input.spentCents > input.amountCents) {
      status = 'over';
    } else if (projectedCents > input.amountCents) {
      status = 'warning';
    }
  }

  return { remainingCents, percentUsed, projectedCents, status };
}
