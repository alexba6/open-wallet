'use client';

import { Input } from '@open-wallet/ui/components/input';
import { ToggleGroup, ToggleGroupItem } from '@open-wallet/ui/components/toggle-group';
import type { RangePreset, useDateRange } from './use-date-range';

const PRESETS: { value: RangePreset; label: string }[] = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: '6m', label: '6 months' },
  { value: '12m', label: '12 months' },
];

export function DateRangePicker({ range }: { range: ReturnType<typeof useDateRange> }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup
        variant="outline"
        aria-label="Preset period"
        spacing={0}
        value={range.activePreset ? [range.activePreset] : []}
        onValueChange={(next) => {
          const [preset] = next;
          if (preset) {
            range.setPreset(preset as RangePreset);
          }
        }}
      >
        {PRESETS.map((preset) => (
          <ToggleGroupItem key={preset.value} value={preset.value}>
            {preset.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div className="flex items-center gap-2 text-sm">
        <Input
          type="date"
          className="w-auto"
          value={range.from}
          onChange={(event) => range.setFrom(event.target.value)}
          aria-label="Start of the period"
        />
        <span className="text-muted-foreground">→</span>
        <Input
          type="date"
          className="w-auto"
          value={range.to}
          onChange={(event) => range.setTo(event.target.value)}
          aria-label="End of the period"
        />
      </div>
    </div>
  );
}
