import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Uuid } from './primitives';
import { TransactionSortField } from './transactions';

/**
 * Filters of a saved view.
 *
 * Deliberately the shape of the URL, and not that of the API: a view is a screen
 * position being restored. Storing translated filters would require translating them
 * back to repopulate the filter bar.
 */
export const SavedViewFilters = z.object({
  from: z.string().nullable().optional(),
  to: z.string().nullable().optional(),
  q: z.string().optional(),
  accounts: z.array(Uuid).optional(),
  categories: z.array(Uuid).optional(),
  /**
   * Missing on a view saved before column sorting was added: `bookedAt` by default in
   * the application.
   */
  sort: TransactionSortField.optional(),
  order: z.enum(['asc', 'desc']).optional(),
});

export const SavedView = z.object({
  id: Uuid,
  name: z.string(),
  icon: z.string().nullable(),
  filters: SavedViewFilters,
  isPinned: z.boolean(),
  position: z.number().int(),
  /** `null` = shared with the whole household. */
  userId: Uuid.nullable(),
});

export type SavedView = z.infer<typeof SavedView>;
export type SavedViewFilters = z.infer<typeof SavedViewFilters>;

export const CreateSavedView = z.object({
  name: z.string().min(1).max(60),
  filters: SavedViewFilters,
  icon: z.string().max(60).optional(),
  isPinned: z.boolean().default(true),
  /** Personal by default; `true` shares it with the household. */
  shared: z.boolean().default(false),
});

const NotFound = { NOT_FOUND: { status: 404, message: 'View not found' } } as const;

export const savedViewsContract = {
  list: oc
    .route({ method: 'GET', path: '/saved-views', tags: ['saved-views'] })
    .output(z.array(SavedView)),

  create: oc
    .route({ method: 'POST', path: '/saved-views', successStatus: 201, tags: ['saved-views'] })
    .input(CreateSavedView)
    .output(SavedView),

  remove: oc
    .route({ method: 'DELETE', path: '/saved-views/{id}', tags: ['saved-views'] })
    .input(z.object({ id: Uuid }))
    .errors(NotFound)
    .output(z.object({ id: Uuid })),
};
