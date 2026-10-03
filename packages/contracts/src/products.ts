import { oc } from '@orpc/contract';
import { z } from 'zod';
import { Cents, IsoDate, Uuid } from './primitives';

export const ProductUnit = z.enum(['UNIT', 'KILOGRAM', 'GRAM', 'LITER', 'MILLILITER']);
export type ProductUnit = z.infer<typeof ProductUnit>;

/** Three decimals at most, like the `Decimal(12, 3)` column receiving it. */
export const Quantity = z
  .number()
  .positive()
  .max(999_999)
  .refine(
    (value) => Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6,
    'three decimals at most',
  );

const NonNegativeCents = Cents.refine((value) => value >= 0, 'cannot be negative');

export const ProductSummary = z.object({
  id: Uuid,
  canonicalLabel: z.string(),
  brand: z.string().nullable(),
  unit: ProductUnit,
  /** Size of one unit sold, expressed in `unit`. `null` = sold by the unit of measure. */
  referenceQuantity: z.number().nullable(),
});

export const Product = ProductSummary.extend({
  defaultCategoryId: Uuid.nullable(),
  /** Purchases counted in the price history: posted or pending expenses. */
  purchaseCount: z.number().int(),
  lastPurchase: z
    .object({
      observedAt: IsoDate,
      unitPriceCents: Cents,
      /** Price per kg, per L or per unit. */
      normalizedPriceCents: Cents.nullable(),
    })
    .nullable(),
});

export type ProductSummary = z.infer<typeof ProductSummary>;
export type Product = z.infer<typeof Product>;

/** A purchase of the product, as recorded by the price history. */
export const PricePoint = z.object({
  id: Uuid,
  observedAt: IsoDate,
  merchantId: Uuid.nullable(),
  merchantName: z.string().nullable(),
  /** Displayed price, before discount. */
  unitPriceCents: Cents,
  /** Price per kg, per L or per unit. */
  normalizedPriceCents: Cents.nullable(),
  quantity: z.number(),
  transactionId: Uuid.nullable(),
  /** Label of the original expense, to get back to it from the product page. */
  transactionDescription: z.string().nullable(),
});

export const MerchantPrice = z.object({
  merchantId: Uuid.nullable(),
  merchantName: z.string().nullable(),
  purchaseCount: z.number().int(),
  lastObservedAt: IsoDate,
  lastNormalizedPriceCents: Cents.nullable(),
  minNormalizedPriceCents: Cents.nullable(),
  /** Last purchase outside the comparison window: its price no longer says where to buy. */
  stale: z.boolean(),
  /** Cheapest at its last price, among at least two recent stores. */
  cheapest: z.boolean(),
});

export const PriceHistory = z.object({
  /** From oldest to most recent. */
  points: z.array(PricePoint),
  /** Comparable stores first, from cheapest to most expensive; old prices next. */
  byMerchant: z.array(MerchantPrice),
  /** Age, in days, beyond which a price is no longer compared. */
  comparableWindowDays: z.number().int(),
});

export type PricePoint = z.infer<typeof PricePoint>;
export type MerchantPrice = z.infer<typeof MerchantPrice>;
export type PriceHistory = z.infer<typeof PriceHistory>;

export const ProductFilters = z.object({
  search: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const CreateProduct = z.object({
  canonicalLabel: z.string().trim().min(1).max(200),
  brand: z.string().trim().max(100).optional(),
  unit: ProductUnit.default('UNIT'),
  referenceQuantity: Quantity.optional(),
  defaultCategoryId: Uuid.optional(),
});

export const UpdateProduct = z.object({
  canonicalLabel: z.string().trim().min(1).max(200).optional(),
  brand: z.string().trim().max(100).nullable().optional(),
  unit: ProductUnit.optional(),
  referenceQuantity: Quantity.nullable().optional(),
  defaultCategoryId: Uuid.nullable().optional(),
});

export const ReceiptItem = z.object({
  id: Uuid,
  lineIndex: z.number().int(),
  productId: Uuid.nullable(),
  /** Label as typed or read on the receipt, frozen at the time of recording. */
  rawLabel: z.string(),
  quantity: z.number(),
  /** Displayed price, before discount: the one the price history follows. */
  unitPriceCents: Cents,
  discountCents: Cents,
  /** Amount paid for the line, computed by the API. */
  totalCents: Cents,
  product: ProductSummary.nullable(),
});

export type ReceiptItem = z.infer<typeof ReceiptItem>;

/**
 * An item targets an existing product, or names a product that the API finds by its
 * normalized label — and creates if it does not exist yet.
 */
export const ReceiptItemInput = z
  .object({
    productId: Uuid.optional(),
    productLabel: z.string().trim().min(1).max(200).optional(),
    quantity: Quantity.default(1),
    unitPriceCents: NonNegativeCents,
    discountCents: NonNegativeCents.default(0),
  })
  .refine((item) => (item.productId === undefined) !== (item.productLabel === undefined), {
    message: 'An item targets either an existing product or a label to create.',
  });

export const ReplaceReceiptItems = z.object({
  items: z.array(ReceiptItemInput).max(300),
});

export type ReceiptItemInput = z.infer<typeof ReceiptItemInput>;

const productErrors = {
  NOT_FOUND: { status: 404, message: 'Product not found' },
  CONFLICT: { status: 409, message: 'Product already exists or is still in use' },
} as const;

const mergeErrors = {
  ...productErrors,
  UNPROCESSABLE: { status: 422, message: 'Fusion impossible' },
} as const;

export const productsContract = {
  list: oc
    .route({ method: 'GET', path: '/products', tags: ['products'] })
    .input(ProductFilters)
    .output(z.array(Product)),

  get: oc
    .route({ method: 'GET', path: '/products/{id}', tags: ['products'] })
    .input(z.object({ id: Uuid }))
    .errors(productErrors)
    .output(Product),

  priceHistory: oc
    .route({
      method: 'GET',
      path: '/products/{id}/price-history',
      summary: 'Price history of a product and comparison by store',
      tags: ['products'],
    })
    .input(z.object({ id: Uuid }))
    .errors(productErrors)
    .output(PriceHistory),

  merge: oc
    .route({
      method: 'POST',
      path: '/products/{id}/merge',
      summary:
        'Merges a duplicate product into another, which takes over its purchases and keeps its label as another name',
      tags: ['products'],
    })
    .input(z.object({ id: Uuid, intoId: Uuid }))
    .errors(mergeErrors)
    .output(Product),

  create: oc
    .route({ method: 'POST', path: '/products', successStatus: 201, tags: ['products'] })
    .input(CreateProduct)
    .errors(productErrors)
    .output(Product),

  update: oc
    .route({ method: 'PATCH', path: '/products/{id}', tags: ['products'] })
    .input(UpdateProduct.extend({ id: Uuid }))
    .errors(productErrors)
    .output(Product),

  remove: oc
    .route({
      method: 'DELETE',
      path: '/products/{id}',
      summary: 'Deletes a product that no item refers to',
      tags: ['products'],
    })
    .input(z.object({ id: Uuid }))
    .errors(productErrors)
    .output(z.object({ id: Uuid })),
};

const itemErrors = {
  NOT_FOUND: { status: 404, message: 'Transaction or product not found' },
  UNPROCESSABLE: { status: 422, message: 'Invalid items' },
  CONFLICT: { status: 409, message: 'Product created concurrently, try again' },
} as const;

export const receiptItemsContract = {
  list: oc
    .route({ method: 'GET', path: '/transactions/{id}/items', tags: ['receipt-items'] })
    .input(z.object({ id: Uuid }))
    .errors(itemErrors)
    .output(z.array(ReceiptItem)),

  replace: oc
    .route({
      method: 'PUT',
      path: '/transactions/{id}/items',
      summary: 'Replaces all the items of an expense',
      tags: ['receipt-items'],
    })
    .input(ReplaceReceiptItems.extend({ id: Uuid }))
    .errors(itemErrors)
    .output(z.array(ReceiptItem)),
};
