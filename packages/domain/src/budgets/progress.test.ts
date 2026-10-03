import { describe, expect, it } from 'vitest';
import { computeBudgetProgress } from './progress.js';

describe('computeBudgetProgress', () => {
  it('halfway through the month, a steady pace projects exactly twice what was spent', () => {
    const result = computeBudgetProgress({
      amountCents: 40_000,
      spentCents: 10_000,
      periodFrom: '2026-08-01',
      periodTo: '2026-08-30', // 30 days
      today: '2026-08-15', // 15 days elapsed
    });

    expect(result.projectedCents).toBe(20_000);
    expect(result.remainingCents).toBe(30_000);
    expect(result.percentUsed).toBeCloseTo(25);
    expect(result.status).toBe('on-track');
  });

  it('warns when the projection exceeds the budget before it actually has', () => {
    const result = computeBudgetProgress({
      amountCents: 40_000,
      spentCents: 25_000,
      periodFrom: '2026-08-01',
      periodTo: '2026-08-30',
      today: '2026-08-15',
    });

    expect(result.percentUsed).toBeCloseTo(62.5);
    expect(result.projectedCents).toBe(50_000);
    expect(result.status).toBe('warning');
  });

  it('"over" as soon as the spending alone exceeds the budget', () => {
    const result = computeBudgetProgress({
      amountCents: 40_000,
      spentCents: 45_000,
      periodFrom: '2026-08-01',
      periodTo: '2026-08-30',
      today: '2026-08-15',
    });

    expect(result.status).toBe('over');
    expect(result.remainingCents).toBe(-5_000);
  });

  it('at the end of the period, the projection is the spending itself', () => {
    const result = computeBudgetProgress({
      amountCents: 40_000,
      spentCents: 18_000,
      periodFrom: '2026-08-01',
      periodTo: '2026-08-30',
      today: '2026-09-05', // after the end
    });

    expect(result.projectedCents).toBe(18_000);
  });

  it('a period that has not started yet projects nothing beyond the spending', () => {
    const result = computeBudgetProgress({
      amountCents: 40_000,
      spentCents: 0,
      periodFrom: '2026-09-01',
      periodTo: '2026-09-30',
      today: '2026-08-15',
    });

    expect(result.projectedCents).toBe(0);
    expect(result.status).toBe('on-track');
  });
});
