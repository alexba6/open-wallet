import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Cents, IsoDate, Uuid } from './primitives';

export const ReconciliationStatus = z.enum(['OPEN', 'BALANCED', 'ADJUSTED']);
export type ReconciliationStatus = z.infer<typeof ReconciliationStatus>;

export const Reconciliation = z.object({
  id: Uuid,
  accountId: Uuid,
  statementDate: IsoDate,
  statementBalanceCents: Cents,
  /** Ledger balance on `statementDate`, at the time of the reconciliation. */
  computedBalanceCents: Cents,
  /** `statementBalanceCents - computedBalanceCents`. Zero: the books are right. */
  differenceCents: Cents,
  status: ReconciliationStatus,
  adjustmentTransactionId: Uuid.nullable(),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
});

export type Reconciliation = z.infer<typeof Reconciliation>;

const NotFound = {
  NOT_FOUND: { status: 404, message: 'Reconciliation not found' },
} as const;

const Conflict = {
  CONFLICT: { status: 409, message: 'Operation impossible in this state' },
} as const;

export const reconciliationsContract = {
  list: oc
    .route({
      method: 'GET',
      path: '/reconciliations',
      summary: 'Reconciliation history of an account',
      tags: ['reconciliations'],
    })
    .input(z.object({ accountId: Uuid }))
    .output(z.array(Reconciliation)),

  /**
   * Checks a statement against the ledger.
   *
   * Replays the same `(accountId, statementDate)` as long as the previous one stayed
   * `OPEN` — a typo in the statement balance must not leave the user stuck behind the
   * unique constraint. A reconciliation already `BALANCED` or `ADJUSTED` is closed and
   * is no longer replayed.
   */
  create: oc
    .route({
      method: 'POST',
      path: '/reconciliations',
      successStatus: 201,
      summary: 'Checks a statement against the ledger',
      tags: ['reconciliations'],
    })
    .input(
      z.object({
        accountId: Uuid,
        statementDate: IsoDate,
        statementBalanceCents: Cents,
      }),
    )
    .errors({ ...NotFound, ...Conflict })
    .output(Reconciliation),

  /** Generates the adjustment entry against `equity.rounding` for an observed gap. */
  adjust: oc
    .route({
      method: 'POST',
      path: '/reconciliations/{id}/adjust',
      summary: 'Generates the adjustment entry for an observed gap',
      tags: ['reconciliations'],
    })
    .input(z.object({ id: Uuid }))
    .errors({ ...NotFound, ...Conflict })
    .output(Reconciliation),
};
