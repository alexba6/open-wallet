import { oc } from '@orpc/contract';
import { z } from 'zod';
import { QueryBool, Uuid } from './primitives';

export const PaymentMethodType = z.enum([
  'CARD',
  'TRANSFER',
  'DIRECT_DEBIT',
  'CASH',
  'CHECK',
  'OTHER',
]);
export type PaymentMethodType = z.infer<typeof PaymentMethodType>;

/**
 * Payment method: how an expense was paid (this card, that direct debit), attached to
 * the real account it debits.
 */
export const PaymentMethod = z.object({
  id: Uuid,
  accountId: Uuid,
  accountName: z.string(),
  type: PaymentMethodType,
  label: z.string(),
  last4: z.string().nullable(),
  /** `null`: shared by the household; otherwise the member who owns it. */
  ownerUserId: Uuid.nullable(),
  /** Offered by default when recording on this account. */
  isDefault: z.boolean(),
  isArchived: z.boolean(),
});

export type PaymentMethod = z.infer<typeof PaymentMethod>;

const Last4 = z.string().regex(/^\d{4}$/, 'four digits');

export const CreatePaymentMethod = z.object({
  accountId: Uuid,
  type: PaymentMethodType,
  label: z.string().trim().min(1).max(80),
  last4: Last4.optional(),
  isDefault: z.boolean().default(false),
  /** `true`: personal method of the member creating it; otherwise shared. */
  personal: z.boolean().default(false),
});

export const UpdatePaymentMethod = z.object({
  type: PaymentMethodType.optional(),
  label: z.string().trim().min(1).max(80).optional(),
  last4: Last4.nullable().optional(),
  isDefault: z.boolean().optional(),
});

const NotFound = { NOT_FOUND: { status: 404, message: 'Payment method not found' } } as const;
const Unprocessable = {
  UNPROCESSABLE: { status: 422, message: 'The account must be a real account of the household' },
} as const;

export const paymentMethodsContract = {
  list: oc
    .route({ method: 'GET', path: '/payment-methods', tags: ['payment-methods'] })
    .input(z.object({ includeArchived: QueryBool.default(false) }))
    .output(z.array(PaymentMethod)),

  create: oc
    .route({
      method: 'POST',
      path: '/payment-methods',
      successStatus: 201,
      tags: ['payment-methods'],
    })
    .input(CreatePaymentMethod)
    .errors({ ...NotFound, ...Unprocessable })
    .output(PaymentMethod),

  update: oc
    .route({ method: 'PATCH', path: '/payment-methods/{id}', tags: ['payment-methods'] })
    .input(UpdatePaymentMethod.extend({ id: Uuid }))
    .errors(NotFound)
    .output(PaymentMethod),

  archive: oc
    .route({
      method: 'POST',
      path: '/payment-methods/{id}/archive',
      summary: 'Archives or unarchives a payment method',
      tags: ['payment-methods'],
    })
    .input(z.object({ id: Uuid, archived: z.boolean().default(true) }))
    .errors(NotFound)
    .output(PaymentMethod),
};
