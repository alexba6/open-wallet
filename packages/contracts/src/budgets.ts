import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Cents, IsoDate, Uuid } from './primitives';

export const BudgetPeriod = z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY']);
export type BudgetPeriod = z.infer<typeof BudgetPeriod>;

export const BudgetStatus = z.enum(['on-track', 'warning', 'over']);
export type BudgetStatus = z.infer<typeof BudgetStatus>;

export const BudgetLine = z.object({
  id: Uuid,
  accountId: Uuid,
  accountName: z.string(),
  /** Hue of the targeted category, for the dot next to the name. */
  accountColor: z.string().nullable(),
  /** Allocated for the current period, rollover included. */
  amountCents: Cents,
  rollover: z.boolean(),
  spentCents: Cents,
  remainingCents: Cents,
  percentUsed: z.number(),
  projectedCents: Cents,
  status: BudgetStatus,
});

export const Budget = z.object({
  id: Uuid,
  name: z.string(),
  period: BudgetPeriod,
  startsOn: IsoDate,
  endsOn: IsoDate.nullable(),
  isActive: z.boolean(),
  /** Bounds of the current period — the one the lines below cover. */
  currentPeriodFrom: IsoDate,
  currentPeriodTo: IsoDate,
  lines: z.array(BudgetLine),
  totalBudgetedCents: Cents,
  totalSpentCents: Cents,
});

export type BudgetLine = z.infer<typeof BudgetLine>;
export type Budget = z.infer<typeof Budget>;

export const BudgetLineInput = z.object({
  accountId: Uuid,
  amountCents: Cents.refine((value) => value > 0, 'must be strictly positive'),
  rollover: z.boolean().default(false),
});

export const CreateBudget = z.object({
  name: z.string().min(1).max(120),
  period: BudgetPeriod.default('MONTHLY'),
  startsOn: IsoDate,
  lines: z.array(BudgetLineInput).min(1),
});

export const UpdateBudget = z.object({
  name: z.string().min(1).max(120).optional(),
  isActive: z.boolean().optional(),
  /** Providing `lines` entirely rewrites the budget's lines. */
  lines: z.array(BudgetLineInput).min(1).optional(),
});

const NotFound = { NOT_FOUND: { status: 404, message: 'Budget not found' } } as const;
const Conflict = {
  CONFLICT: { status: 409, message: 'Operation impossible in this state' },
} as const;

export const budgetsContract = {
  list: oc
    .route({ method: 'GET', path: '/budgets', tags: ['budgets'] })
    .input(z.object({ includeInactive: z.union([z.boolean(), z.stringbool()]).default(false) }))
    .output(z.array(Budget)),

  get: oc
    .route({ method: 'GET', path: '/budgets/{id}', tags: ['budgets'] })
    .input(z.object({ id: Uuid }))
    .errors(NotFound)
    .output(Budget),

  create: oc
    .route({ method: 'POST', path: '/budgets', successStatus: 201, tags: ['budgets'] })
    .input(CreateBudget)
    .errors(Conflict)
    .output(Budget),

  update: oc
    .route({ method: 'PATCH', path: '/budgets/{id}', tags: ['budgets'] })
    .input(UpdateBudget.extend({ id: Uuid }))
    .errors({ ...NotFound, ...Conflict })
    .output(Budget),

  remove: oc
    .route({ method: 'DELETE', path: '/budgets/{id}', tags: ['budgets'] })
    .input(z.object({ id: Uuid }))
    .errors(NotFound)
    .output(z.object({ id: Uuid })),
};
