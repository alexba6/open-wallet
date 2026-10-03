/**
 * Formatting for display. No computation here: amounts already arrive as integer cents
 * from the API.
 */

const EUR = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'EUR',
});

const EUR_SIGNED = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'EUR',
  signDisplay: 'exceptZero',
});

export function formatCents(cents: number, options?: { signed?: boolean }): string {
  return (options?.signed ? EUR_SIGNED : EUR).format(cents / 100);
}

const DATE_SHORT = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' });
const DATE_FULL = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' });

/** `2026-08-20` → "20 Aug". Interpreted in UTC: an accounting date has no time. */
export function formatIsoDate(iso: string, style: 'short' | 'full' = 'short'): string {
  const date = new Date(`${iso}T12:00:00.000Z`);
  return (style === 'short' ? DATE_SHORT : DATE_FULL).format(date);
}

const DATE_DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

/**
 * `2026-08-20` → "Thursday 20 August", "Today" or "Yesterday".
 *
 * Subheading of the card view: on a statement, the date is read once per day and not
 * once per row.
 */
export function formatDayLabel(iso: string): string {
  const today = todayIso();
  if (iso === today) {
    return 'Today';
  }

  const yesterday = new Date(new Date(`${today}T12:00:00.000Z`).getTime() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  if (iso === yesterday) {
    return 'Yesterday';
  }

  return DATE_DAY.format(new Date(`${iso}T12:00:00.000Z`));
}

/** Today's date in accounting format, in local time. */
export function todayIso(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

/** First day of the current month, in accounting format. */
export function startOfMonthIso(): string {
  return `${todayIso().slice(0, 7)}-01`;
}
