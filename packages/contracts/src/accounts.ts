import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Cents, IsoDate, QueryArray, QueryBool, Uuid } from './primitives';

export const AccountKind = z.enum(['ASSET', 'LIABILITY', 'INCOME', 'EXPENSE', 'EQUITY']);
export const AccountSubtype = z.enum([
  'CHECKING',
  'SAVINGS',
  'CASH',
  'CREDIT_CARD',
  'LOAN',
  'BROKERAGE',
  'LIFE_INSURANCE',
  'CRYPTO',
  'REAL_ESTATE',
  'OTHER',
]);

export type AccountKind = z.infer<typeof AccountKind>;
export type AccountSubtype = z.infer<typeof AccountSubtype>;

/**
 * Category palette — closed, not a free colour.
 *
 * An arbitrary value (`#3b82f6`) would force every screen to gamble on contrast, and
 * the same blue that stands out on white vanishes on a dark background. A hue name
 * resolves into a theme variable: the stylesheet decides the light and dark values, and
 * storage stays stable if the visual identity moves.
 */
export const CategoryColor = z.enum([
  'rose',
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'fuchsia',
  'slate',
]);

export type CategoryColor = z.infer<typeof CategoryColor>;
export const CATEGORY_COLORS = CategoryColor.options;

/** Real accounts, those money actually sits on. */
export const REAL_KINDS = ['ASSET', 'LIABILITY'] as const;
/** Accounts displayed as "categories". Same table, same engine. */
export const CATEGORY_KINDS = ['EXPENSE', 'INCOME'] as const;

export const Account = z.object({
  id: Uuid,
  parentId: Uuid.nullable(),
  kind: AccountKind,
  subtype: AccountSubtype.nullable(),
  name: z.string(),
  slug: z.string(),
  path: z.string(),
  currency: z.string().length(3),
  isSystem: z.boolean(),
  isArchived: z.boolean(),
  excludeFromNetWorth: z.boolean(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  institution: z.string().nullable(),
  ibanLast4: z.string().nullable(),
  position: z.number().int(),
});

export const AccountWithBalance = Account.extend({
  /** Balance on the requested date, derived from entries. Never stored. */
  balanceCents: Cents,
});

/** A node of the tree, its children nested. */
export type AccountNode = z.infer<typeof Account> & { children: AccountNode[] };

export const AccountNode: z.ZodType<AccountNode> = Account.extend({
  children: z.lazy(() => z.array(AccountNode)),
});

export type Account = z.infer<typeof Account>;
export type AccountWithBalance = z.infer<typeof AccountWithBalance>;

export const CreateAccount = z.object({
  kind: AccountKind,
  name: z.string().min(1).max(120),
  parentId: Uuid.optional(),
  subtype: AccountSubtype.optional(),
  /** Derived from the name if not provided. Immutable afterwards. */
  slug: z
    .string()
    .regex(/^[a-z0-9.-]+$/, 'lowercase letters, digits, dots and hyphens only')
    .optional(),
  currency: z.string().length(3).default('EUR'),
  icon: z.string().max(60).optional(),
  /** Missing on a subcategory: it then inherits the parent's hue. */
  color: CategoryColor.optional(),
  institution: z.string().max(120).optional(),
  ibanLast4: z.string().length(4).optional(),
  excludeFromNetWorth: z.boolean().default(false),
  /** Opening balance, backed by the "Opening balance" equity account. */
  openingBalanceCents: Cents.optional(),
  openingBalanceDate: IsoDate.optional(),
});

export const UpdateAccount = z.object({
  name: z.string().min(1).max(120).optional(),
  subtype: AccountSubtype.nullable().optional(),
  parentId: Uuid.nullable().optional(),
  icon: z.string().max(60).nullable().optional(),
  color: CategoryColor.nullable().optional(),
  institution: z.string().max(120).nullable().optional(),
  ibanLast4: z.string().length(4).nullable().optional(),
  excludeFromNetWorth: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
});

const NotFound = {
  NOT_FOUND: { status: 404, message: 'Account not found' },
} as const;

const Conflict = {
  CONFLICT: { status: 409, message: 'Operation impossible in this state' },
} as const;

export const accountsContract = {
  list: oc
    .route({ method: 'GET', path: '/accounts', summary: 'Real accounts', tags: ['accounts'] })
    .input(
      z.object({
        kind: QueryArray(AccountKind).optional(),
        includeArchived: QueryBool.default(false),
        /** Adds the current balance — one more aggregate query. */
        withBalance: QueryBool.default(false),
        asOf: IsoDate.optional(),
      }),
    )
    .output(z.array(AccountWithBalance)),

  get: oc
    .route({ method: 'GET', path: '/accounts/{id}', tags: ['accounts'] })
    .input(z.object({ id: Uuid }))
    .errors(NotFound)
    .output(AccountWithBalance),

  create: oc
    .route({ method: 'POST', path: '/accounts', successStatus: 201, tags: ['accounts'] })
    .input(CreateAccount)
    .errors({ ...NotFound, ...Conflict })
    .output(Account),

  update: oc
    .route({ method: 'PATCH', path: '/accounts/{id}', tags: ['accounts'] })
    .input(UpdateAccount.extend({ id: Uuid }))
    .errors({ ...NotFound, ...Conflict })
    .output(Account),

  archive: oc
    .route({
      method: 'POST',
      path: '/accounts/{id}/archive',
      summary: 'Archives or unarchives an account',
      tags: ['accounts'],
    })
    .input(z.object({ id: Uuid, archived: z.boolean().default(true) }))
    .errors({ ...NotFound, ...Conflict })
    .output(Account),

  /** Categories = EXPENSE and INCOME accounts, returned as a tree. */
  categories: oc
    .route({ method: 'GET', path: '/categories', tags: ['accounts'] })
    .input(z.object({ includeArchived: QueryBool.default(false) }))
    .output(z.array(AccountNode)),
};
