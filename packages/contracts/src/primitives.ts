import { z } from 'zod';

/**
 * Amount in cents. `BigInt` in the database, `number` on the wire.
 *
 * Cents fit comfortably within `Number.MAX_SAFE_INTEGER` (90 trillion euros), but this
 * is checked explicitly: an amount that silently overflows is a class of bug nobody
 * wants to meet.
 */
export const Cents = z.number().int().refine(Number.isSafeInteger, 'unsafe integer');

/**
 * Accounting date, without time or time zone. The 31st at 11 pm must not shift to
 * another month.
 */
export const IsoDate = z.iso.date();

export const Uuid = z.uuid();

/** Code devise ISO 4217. */
export const CurrencyCode = z.string().length(3).toUpperCase();

export type Cents = z.infer<typeof Cents>;
export type IsoDate = z.infer<typeof IsoDate>;
export type Uuid = z.infer<typeof Uuid>;

/**
 * Repeatable query parameter, tolerant of a single value.
 *
 * `?kind=ASSET` and `?kind=ASSET&kind=LIABILITY` must both work: a query string does
 * not distinguish "one element" from "a list of one element", and requiring the client
 * to know that would be a trap.
 */
export function QueryArray<T extends z.ZodType>(schema: T) {
  // A union rather than a `preprocess`: the latter would type the input as `unknown`
  // and deprive the typed client of any checking.
  return z.union([z.array(schema), schema.transform((value) => [value])]);
}

/**
 * Query boolean, accepted as `true` as well as "true".
 *
 * A query string only carries text, but the typed client handles booleans:
 * `z.stringbool()` alone would impose `'true'` on the TypeScript caller, which would be
 * absurd.
 */
export const QueryBool = z.union([z.boolean(), z.stringbool()]);
