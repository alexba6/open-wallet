import { oc } from '@orpc/contract';
import { z } from 'zod';
import { CategoryColor } from './accounts';
import { Uuid } from './primitives';

/**
 * Free-form tags, cutting across categories: "holidays 2026", "refundable", "kitchen
 * works". A transaction may carry several.
 */
export const Tag = z.object({
  id: Uuid,
  name: z.string(),
  color: z.string().nullable(),
  transactionCount: z.number().int(),
});

export type Tag = z.infer<typeof Tag>;

const TagName = z.string().trim().min(1).max(60);

export const CreateTag = z.object({ name: TagName, color: CategoryColor.optional() });
export const UpdateTag = z.object({
  name: TagName.optional(),
  color: CategoryColor.nullable().optional(),
});

const NotFound = { NOT_FOUND: { status: 404, message: 'Tag not found' } } as const;
const Conflict = { CONFLICT: { status: 409, message: 'A tag already has this name' } } as const;

export const tagsContract = {
  list: oc.route({ method: 'GET', path: '/tags', tags: ['tags'] }).output(z.array(Tag)),

  create: oc
    .route({ method: 'POST', path: '/tags', successStatus: 201, tags: ['tags'] })
    .input(CreateTag)
    .errors(Conflict)
    .output(Tag),

  update: oc
    .route({ method: 'PATCH', path: '/tags/{id}', tags: ['tags'] })
    .input(UpdateTag.extend({ id: Uuid }))
    .errors({ ...NotFound, ...Conflict })
    .output(Tag),

  remove: oc
    .route({
      method: 'DELETE',
      path: '/tags/{id}',
      summary: 'Deletes a tag and removes it from its transactions',
      tags: ['tags'],
    })
    .input(z.object({ id: Uuid }))
    .errors(NotFound)
    .output(z.object({ id: Uuid })),

  forTransaction: oc
    .route({ method: 'GET', path: '/transactions/{id}/tags', tags: ['tags'] })
    .input(z.object({ id: Uuid }))
    .errors({ NOT_FOUND: { status: 404, message: 'Transaction not found' } })
    .output(z.array(Tag)),

  setForTransaction: oc
    .route({
      method: 'PUT',
      path: '/transactions/{id}/tags',
      summary: 'Replaces the tags of a transaction',
      tags: ['tags'],
    })
    .input(z.object({ id: Uuid, tagIds: z.array(Uuid).max(20) }))
    .errors({ NOT_FOUND: { status: 404, message: 'Transaction or tag not found' } })
    .output(z.array(Tag)),
};
