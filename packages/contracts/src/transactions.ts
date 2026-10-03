import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Account } from './accounts';
import { Cents, IsoDate, QueryArray, QueryBool, Uuid } from './primitives';

export const TransactionKind = z.enum([
  'EXPENSE',
  'INCOME',
  'TRANSFER',
  'ADJUSTMENT',
  'OPENING_BALANCE',
]);
export const TransactionStatus = z.enum(['DRAFT', 'PENDING', 'POSTED', 'VOID']);
export const TransactionSource = z.enum([
  'MANUAL',
  'OCR_RECEIPT',
  'OCR_INVOICE',
  'OCR_STATEMENT',
  'RECURRING_ENGINE',
  'RECONCILIATION',
]);

export type TransactionKind = z.infer<typeof TransactionKind>;
export type TransactionStatus = z.infer<typeof TransactionStatus>;

export const LedgerEntry = z.object({
  id: Uuid,
  accountId: Uuid,
  /** Signed: debit > 0, credit < 0. The sum per transaction is always 0. */
  amountCents: Cents,
  memo: z.string().nullable(),
  position: z.number().int(),
  account: Account.pick({
    id: true,
    name: true,
    kind: true,
    path: true,
    color: true,
  }).optional(),
});

export const Transaction = z.object({
  id: Uuid,
  kind: TransactionKind,
  status: TransactionStatus,
  source: TransactionSource,
  bookedAt: IsoDate,
  occurredAt: IsoDate.nullable(),
  description: z.string(),
  note: z.string().nullable(),
  /** Always positive: the direction is carried by `kind`. */
  amountCents: Cents,
  currency: z.string().length(3),
  merchantId: Uuid.nullable(),
  paymentMethodId: Uuid.nullable(),
});

export const TransactionDetail = Transaction.extend({
  entries: z.array(LedgerEntry),
});

export type Transaction = z.infer<typeof Transaction>;
export type TransactionDetail = z.infer<typeof TransactionDetail>;

/** Allocation to a category. A negative amount expresses a refund. */
export const AllocationLine = z.object({
  categoryId: Uuid,
  amountCents: Cents,
  memo: z.string().max(500).optional(),
});

export const CreateTransaction = z.object({
  kind: z.enum(['EXPENSE', 'INCOME']),
  /** Real account debited or credited. */
  accountId: Uuid,
  bookedAt: IsoDate,
  occurredAt: IsoDate.optional(),
  description: z.string().min(1).max(300),
  note: z.string().max(2000).optional(),
  status: TransactionStatus.default('POSTED'),
  merchantId: Uuid.optional(),
  paymentMethodId: Uuid.optional(),
  /** One line per category. Several lines = split. */
  lines: z.array(AllocationLine).min(1),
});

export const UpdateTransaction = z.object({
  bookedAt: IsoDate.optional(),
  occurredAt: IsoDate.nullable().optional(),
  description: z.string().min(1).max(300).optional(),
  note: z.string().max(2000).nullable().optional(),
  status: TransactionStatus.optional(),
  merchantId: Uuid.nullable().optional(),
  paymentMethodId: Uuid.nullable().optional(),
  /** Providing `lines` (and `accountId`) entirely rewrites the entries. */
  accountId: Uuid.optional(),
  lines: z.array(AllocationLine).min(1).optional(),
  /** Transfer only: new source and/or destination accounts. */
  fromAccountId: Uuid.optional(),
  toAccountId: Uuid.optional(),
  /** Transfer only: new amount. */
  amountCents: Cents.refine((value) => value > 0, 'must be strictly positive').optional(),
});

export const CreateTransfer = z.object({
  fromAccountId: Uuid,
  toAccountId: Uuid,
  amountCents: Cents.refine((value) => value > 0, 'must be strictly positive'),
  bookedAt: IsoDate,
  description: z.string().min(1).max(300).default('Transfer'),
  note: z.string().max(2000).optional(),
  status: TransactionStatus.default('POSTED'),
});

/**
 * Columns sortable at database level, each a plain column of `Transaction` — none
 * crosses a relation. Account and category stay out of this list: a transaction may
 * target several accounts (transfer) or several categories (split), and there is no
 * obvious answer to "which one is the sort key?". The screen therefore sorts them
 * itself, on the loaded page.
 */
export const TransactionSortField = z.enum(['bookedAt', 'amountCents', 'description']);
export type TransactionSortField = z.infer<typeof TransactionSortField>;

export const TransactionFilters = z.object({
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  accountIds: QueryArray(Uuid).optional(),
  categoryIds: QueryArray(Uuid).optional(),
  /** Includes the whole subtree of a category, through the materialized path. */
  includeDescendants: QueryBool.default(true),
  kinds: QueryArray(TransactionKind).optional(),
  statuses: QueryArray(TransactionStatus).default(['POSTED', 'PENDING']),
  merchantIds: QueryArray(Uuid).optional(),
  paymentMethodIds: QueryArray(Uuid).optional(),
  /** Transactions carrying at least one of these tags. */
  tagIds: QueryArray(Uuid).optional(),
  amountMin: Cents.optional(),
  amountMax: Cents.optional(),
  search: z.string().max(200).optional(),
  /** Opaque cursor, never an offset. */
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  sortBy: TransactionSortField.default('bookedAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export const TransactionPage = z.object({
  items: z.array(TransactionDetail),
  /** To be passed back as is to get the next page. `null` = end of the list. */
  nextCursor: z.string().nullable(),
  /** Total of the transactions matching the filters, cursor aside. */
  totalCount: z.number().int(),
});

export type TransactionFilters = z.infer<typeof TransactionFilters>;
export type TransactionPage = z.infer<typeof TransactionPage>;

const errors = {
  NOT_FOUND: { status: 404, message: 'Transaction not found' },
  UNPROCESSABLE: { status: 422, message: 'Invalid entries' },
} as const;

export const transactionsContract = {
  list: oc
    .route({ method: 'GET', path: '/transactions', tags: ['transactions'] })
    .input(TransactionFilters)
    .output(TransactionPage),

  get: oc
    .route({ method: 'GET', path: '/transactions/{id}', tags: ['transactions'] })
    .input(z.object({ id: Uuid }))
    .errors(errors)
    .output(TransactionDetail),

  create: oc
    .route({ method: 'POST', path: '/transactions', successStatus: 201, tags: ['transactions'] })
    .input(CreateTransaction)
    .errors(errors)
    .output(TransactionDetail),

  update: oc
    .route({ method: 'PATCH', path: '/transactions/{id}', tags: ['transactions'] })
    .input(UpdateTransaction.extend({ id: Uuid }))
    .errors(errors)
    .output(TransactionDetail),

  remove: oc
    .route({
      method: 'DELETE',
      path: '/transactions/{id}',
      summary: 'Archives a transaction and deletes its entries',
      tags: ['transactions'],
    })
    .input(z.object({ id: Uuid }))
    .errors(errors)
    .output(z.object({ id: Uuid })),

  transfer: oc
    .route({ method: 'POST', path: '/transfers', successStatus: 201, tags: ['transactions'] })
    .input(CreateTransfer)
    .errors(errors)
    .output(TransactionDetail),
};
