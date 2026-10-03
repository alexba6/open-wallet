import { LedgerErrors } from '../orpc/errors.js';

/**
 * BigInt in the database, number on the wire.
 *
 * Cents fit comfortably within `Number.MAX_SAFE_INTEGER` (90 trillion euros), but this
 * is checked rather than assumed: an amount that silently overflows is the worst kind
 * of corruption, because it is undetectable after the fact.
 */
export function toCents(value: bigint | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }

  const asNumber = Number(value);
  if (!Number.isSafeInteger(asNumber)) {
    throw LedgerErrors.unprocessable(`Amount outside the representable range: ${value}`);
  }

  return asNumber;
}

/** Accounting date as `YYYY-MM-DD`, without time or time zone. */
export function toIsoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Interprets an accounting date as midnight UTC.
 *
 * PostgreSQL stores a `DATE`, but the driver sends a timestamp: building it in local
 * time would shift any entry made on a summer evening to another day.
 */
export function fromIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}
