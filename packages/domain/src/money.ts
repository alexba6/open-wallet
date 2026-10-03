/**
 * Monetary arithmetic in cents.
 *
 * No float comes in or out of here. The only places where a decimal `number` appears
 * are formatting for display and parsing user input — both explicit and tested.
 */

/** Defensive upper bound: beyond it, it is a typing error, not a net worth. */
const MAX_CENTS = Number.MAX_SAFE_INTEGER;

export class InvalidAmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAmountError';
  }
}

/** Checks that a value is a usable amount in cents. */
export function assertCents(value: number): asserts value is number {
  if (!Number.isInteger(value)) {
    throw new InvalidAmountError(`Non-integer amount: ${value}`);
  }
  if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_CENTS) {
    throw new InvalidAmountError(`Amount out of bounds: ${value}`);
  }
}

export function addCents(...amounts: number[]): number {
  let total = 0;
  for (const amount of amounts) {
    assertCents(amount);
    total += amount;
  }
  assertCents(total);
  return total;
}

export function negateCents(amount: number): number {
  assertCents(amount);
  return -amount;
}

/**
 * Applies a percentage expressed in basis points (1 bps = 0.01%). Rounded to the
 * nearest cent, half away from zero — the usual rounding of banks.
 */
export function applyBasisPoints(amount: number, bps: number): number {
  assertCents(amount);
  if (!Number.isInteger(bps)) {
    throw new InvalidAmountError(`Non-integer basis points: ${bps}`);
  }
  const raw = (amount * bps) / 10_000;
  return Math.sign(raw) * Math.round(Math.abs(raw));
}

/**
 * Splits an amount into `parts` portions whose sum is exactly equal to the original.
 * The remainder is handed out one cent at a time to the first parts — without it,
 * splitting €10.00 in 3 loses a cent.
 */
export function allocateCents(amount: number, parts: number): number[] {
  assertCents(amount);
  if (!Number.isInteger(parts) || parts < 1) {
    throw new InvalidAmountError(`Invalid number of parts: ${parts}`);
  }

  const sign = amount < 0 ? -1 : 1;
  const absolute = Math.abs(amount);
  const base = Math.floor(absolute / parts);
  const remainder = absolute - base * parts;

  return Array.from({ length: parts }, (_, index) => sign * (base + (index < remainder ? 1 : 0)));
}

/** Parses user input with either decimal separator: "45,90", "1 234.56", "-12". */
export function parseAmountToCents(input: string): number {
  const normalized = input
    .trim()
    .replace(/\s| | /g, '')
    .replace(',', '.');

  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new InvalidAmountError(`Unreadable amount: "${input}"`);
  }

  const [whole = '0', decimals = ''] = normalized.split('.');
  const sign = whole.startsWith('-') ? -1 : 1;
  const wholeCents = Number.parseInt(whole, 10) * 100;
  const fractionCents = Number.parseInt(decimals.padEnd(2, '0') || '0', 10);

  const total = wholeCents + sign * fractionCents;
  assertCents(total);
  return total;
}

/** Formats an amount in cents for display. */
export function formatCents(
  amount: number,
  { locale = 'en-GB', currency = 'EUR' }: { locale?: string; currency?: string } = {},
): string {
  assertCents(amount);
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount / 100);
}
