import { oc } from '@orpc/contract';
import { z } from 'zod';
import { SessionUser } from './auth';
import { CurrencyCode, Uuid } from './primitives';

/**
 * The household as a collection: create one, move from one to another, leave it. What
 * concerns the *active* household — its name, its members — lives in `settings`,
 * because the settings screen carries it.
 *
 * The three routes return the whole session rather than an acknowledgement: each moves
 * the active household, so the front end has nothing to piece together — it replaces
 * its session and empties its cache, whose every entry belonged to the previous
 * household.
 */

export const HouseholdName = z.string().trim().min(2).max(60);

export const CreateHousehold = z.object({
  name: HouseholdName,
  /** Time zone of accounting dates: the 31st at 11 pm must not shift to another month. */
  timezone: z.string().trim().min(1).max(64).default('Europe/Paris'),
  /**
   * Currency of the ledger. Set here once and for all: every balance, budget and
   * snapshot already written assumes it.
   */
  currency: CurrencyCode.default('EUR'),
});

export type CreateHousehold = z.infer<typeof CreateHousehold>;

const Forbidden = {
  FORBIDDEN: { status: 403, message: 'You do not belong to this household' },
} as const;

export const householdsContract = {
  create: oc
    .route({
      method: 'POST',
      path: '/households',
      summary: 'Creates a household and switches to it',
      successStatus: 201,
      tags: ['households'],
    })
    .input(CreateHousehold)
    .errors({
      CONFLICT: { status: 409, message: 'A household already has this name' },
    })
    .output(SessionUser),

  switch: oc
    .route({
      method: 'POST',
      path: '/households/switch',
      summary: 'Changes the active household of the session',
      tags: ['households'],
    })
    .input(z.object({ tenantId: Uuid }))
    .errors(Forbidden)
    .output(SessionUser),

  leave: oc
    .route({
      method: 'POST',
      path: '/households/leave',
      summary: 'Leaves a household',
      tags: ['households'],
    })
    .input(z.object({ tenantId: Uuid }))
    .errors({
      ...Forbidden,
      CONFLICT: {
        status: 409,
        message: 'This household cannot be left as it stands',
      },
    })
    .output(SessionUser),
};
