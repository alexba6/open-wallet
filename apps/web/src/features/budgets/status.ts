import type { BudgetStatus } from '@open-wallet/contracts';

export const BUDGET_STATUS_LABEL: Record<BudgetStatus, string> = {
  'on-track': 'on track',
  warning: 'close to the limit',
  over: 'overspent',
};

/**
 * The hue of a budget line's gauge.
 *
 * Theme tokens, never raw colours: light/dark follows on its own. Shared between the
 * card of the Budgets screen and the dashboard summary — two places where the same
 * overspending must have the same colour.
 */
export function budgetIndicatorClass(status: BudgetStatus): string {
  if (status === 'over') {
    return '[&_[data-slot=progress-indicator]]:bg-destructive';
  }
  if (status === 'warning') {
    return '[&_[data-slot=progress-indicator]]:bg-warning';
  }
  return '[&_[data-slot=progress-indicator]]:bg-success';
}
