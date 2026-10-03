import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Uuid } from './primitives';

/**
 * Merchants: who the money went to.
 *
 * A merchant carries aliases (the labels under which it appears on a statement or a
 * receipt: "CB CARREFOUR 4523", "Carrefour Market") and may offer a default category,
 * reused when recording.
 */
export const Merchant = z.object({
  id: Uuid,
  name: z.string(),
  defaultCategoryId: Uuid.nullable(),
  website: z.string().nullable(),
  aliases: z.array(z.string()),
  /** Attached transactions, all dates included. */
  transactionCount: z.number().int(),
});

export type Merchant = z.infer<typeof Merchant>;

const MerchantName = z.string().trim().min(1).max(120);
const AliasPattern = z.string().trim().min(1).max(200);

export const CreateMerchant = z.object({
  name: MerchantName,
  defaultCategoryId: Uuid.optional(),
  website: z.url().max(300).optional(),
  aliases: z.array(AliasPattern).max(50).optional(),
});

export const UpdateMerchant = z.object({
  name: MerchantName.optional(),
  defaultCategoryId: Uuid.nullable().optional(),
  website: z.url().max(300).nullable().optional(),
});

const NotFound = { NOT_FOUND: { status: 404, message: 'Merchant not found' } } as const;
const Conflict = {
  CONFLICT: { status: 409, message: 'Merchant already exists or is still in use' },
} as const;

export const merchantsContract = {
  list: oc
    .route({ method: 'GET', path: '/merchants', tags: ['merchants'] })
    .input(
      z.object({
        search: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      }),
    )
    .output(z.array(Merchant)),

  get: oc
    .route({ method: 'GET', path: '/merchants/{id}', tags: ['merchants'] })
    .input(z.object({ id: Uuid }))
    .errors(NotFound)
    .output(Merchant),

  create: oc
    .route({ method: 'POST', path: '/merchants', successStatus: 201, tags: ['merchants'] })
    .input(CreateMerchant)
    .errors({ ...NotFound, ...Conflict })
    .output(Merchant),

  update: oc
    .route({ method: 'PATCH', path: '/merchants/{id}', tags: ['merchants'] })
    .input(UpdateMerchant.extend({ id: Uuid }))
    .errors({ ...NotFound, ...Conflict })
    .output(Merchant),

  addAlias: oc
    .route({
      method: 'POST',
      path: '/merchants/{id}/aliases',
      summary: 'Adds a label under which the merchant appears',
      tags: ['merchants'],
    })
    .input(z.object({ id: Uuid, pattern: AliasPattern }))
    .errors(NotFound)
    .output(Merchant),

  merge: oc
    .route({
      method: 'POST',
      path: '/merchants/{id}/merge',
      summary:
        'Merges a duplicate merchant into another, which takes over its transactions and keeps its name as an alias',
      tags: ['merchants'],
    })
    .input(z.object({ id: Uuid, intoId: Uuid }))
    .errors({ ...NotFound, UNPROCESSABLE: { status: 422, message: 'Fusion impossible' } })
    .output(Merchant),

  remove: oc
    .route({
      method: 'DELETE',
      path: '/merchants/{id}',
      summary: 'Deletes a merchant that no transaction refers to',
      tags: ['merchants'],
    })
    .input(z.object({ id: Uuid }))
    .errors({ ...NotFound, ...Conflict })
    .output(z.object({ id: Uuid })),
};
