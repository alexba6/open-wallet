'use client';

import { parseAsString, useQueryStates } from 'nuqs';
import { useMemo } from 'react';
import { todayIso } from '@/lib/format';

export type RangePreset = '7d' | '30d' | '90d' | '6m' | '12m';

const PRESET_DAYS: Record<RangePreset, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '6m': 182,
  '12m': 365,
};

function subtractDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/**
 * Date range carried by the URL, like the Transactions filters: a "last quarter
 * analysis" view can be bookmarked and reloaded as is.
 */
export function useDateRange() {
  const [raw, setRaw] = useQueryStates(
    { from: parseAsString, to: parseAsString },
    { history: 'replace', clearOnDefault: true },
  );

  const today = todayIso();
  const from = raw.from ?? subtractDays(today, PRESET_DAYS['30d']);
  const to = raw.to ?? today;

  /** The active preset, or `null` if the dates were typed by hand. */
  const activePreset = useMemo<RangePreset | null>(() => {
    if (to !== today) {
      return null;
    }
    const match = (Object.entries(PRESET_DAYS) as [RangePreset, number][]).find(
      ([, days]) => from === subtractDays(today, days),
    );
    return match?.[0] ?? null;
  }, [from, to, today]);

  const setPreset = (preset: RangePreset) => {
    void setRaw({ from: subtractDays(today, PRESET_DAYS[preset]), to: null });
  };

  return {
    from,
    to,
    activePreset,
    setPreset,
    setFrom: (value: string) => void setRaw({ from: value || null }),
    setTo: (value: string) => void setRaw({ to: value || null }),
  };
}
