import { Badge } from '@open-wallet/ui/components/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import { cn } from '@open-wallet/ui/lib/utils';
import { ArrowDownRight, ArrowUpRight, type LucideIcon, Minus } from 'lucide-react';

export type StatTone = 'positive' | 'negative' | 'neutral';

/**
 * The change shown as a badge.
 *
 * `direction` and `tone` are deliberately separate: a rising expense points up *and*
 * shows in red. Merging the two would force each tile to lie about either the arrow or
 * the colour.
 */
export interface StatDelta {
  /** Already formatted by the caller — the tile computes nothing. */
  label: string;
  tone: StatTone;
  direction: 'up' | 'down' | 'flat';
}

const DELTA_ICON = { up: ArrowUpRight, down: ArrowDownRight, flat: Minus } as const;

const TONE_CLASS: Record<StatTone, string> = {
  positive: 'bg-success/10 text-success',
  negative: 'bg-destructive/10 text-destructive',
  neutral: 'bg-muted text-muted-foreground',
};

/**
 * An indicator tile: a heading, a figure, its change, its sketch.
 *
 * The reading order is set once and for all — discreet uppercase label, large amount,
 * small context, curve at the foot of the tile — so that a row of four tiles is scanned
 * in a single vertical sweep rather than tile by tile. The curve is left to the caller:
 * the tile does not know where the figures come from, and does not need to.
 */
export function StatCard({
  label,
  value,
  icon: Icon,
  delta,
  hint,
  chart,
  valueTone,
  className,
}: {
  label: string;
  value: string;
  icon?: LucideIcon;
  delta?: StatDelta;
  hint?: string;
  /** Full-width sketch placed at the foot of the tile — see `MicroArea`/`MicroBars`. */
  chart?: React.ReactNode;
  valueTone?: StatTone;
  className?: string;
}) {
  const DeltaIcon = delta ? DELTA_ICON[delta.direction] : null;

  return (
    <Card className={cn('gap-0', className)}>
      <CardHeader>
        <CardDescription className="flex items-center gap-1.5 font-medium text-[0.6875rem] uppercase tracking-[0.08em]">
          {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
          <span className="truncate">{label}</span>
        </CardDescription>

        <CardTitle
          className={cn(
            'mt-1 font-semibold text-2xl tabular-nums tracking-tight',
            valueTone === 'positive' && 'text-success',
            valueTone === 'negative' && 'text-destructive',
          )}
        >
          {value}
        </CardTitle>

        {delta && DeltaIcon && (
          <CardAction>
            <Badge className={cn('gap-0.5 tabular-nums', TONE_CLASS[delta.tone])}>
              <DeltaIcon aria-hidden />
              {delta.label}
            </Badge>
          </CardAction>
        )}
      </CardHeader>

      {hint && (
        <CardContent className="mt-1.5">
          <p className="text-muted-foreground text-xs">{hint}</p>
        </CardContent>
      )}

      {/* The sketch bites into the card's bottom padding: it serves as a base, not as
          content — the card stays `overflow-hidden`, so the gradient stops cleanly on
          the rounded corner. */}
      {chart && <div className="mt-4 mb-[calc(var(--card-spacing)*-1)]">{chart}</div>}
    </Card>
  );
}
