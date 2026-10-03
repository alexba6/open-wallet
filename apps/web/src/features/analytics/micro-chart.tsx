'use client';

import { cn } from '@open-wallet/ui/lib/utils';
import { useId } from 'react';

/**
 * Two hand-drawn sketches, in SVG, for the indicator tiles.
 *
 * Recharts can do them, but it installs a measuring container, a context and an
 * animation for three strokes without axis or tooltip — these curves are not read, they
 * are glanced at. The drawing sits in a fixed 100 × 32 frame stretched to the available
 * width (`preserveAspectRatio` set to `none`): nothing needs measuring in JavaScript,
 * so it renders correctly from the first frame. `vector-effect` then gives the stroke
 * back its real thickness, which the horizontal stretch would otherwise have crushed.
 *
 * The colour comes from `currentColor`: the caller sets a text class (`text-success`,
 * `text-muted-foreground`…) and the theme follows on its own.
 */

const VIEW_WIDTH = 100;
const VIEW_HEIGHT = 32;
/** Top and bottom margin, so that an extreme does not stick to the frame. */
const PADDING = 2;

/** A curve and its gradient — the evolution of a continuous value. */
export function MicroArea({ values, className }: { values: number[]; className?: string }) {
  const gradientId = useId();

  if (values.length < 2) {
    return <div aria-hidden className={cn('h-8 w-full', className)} />;
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  // A perfectly flat series would divide by zero: it sits in the middle.
  const span = max - min || 1;
  const step = VIEW_WIDTH / (values.length - 1);
  const y = (value: number) =>
    VIEW_HEIGHT - PADDING - ((value - min) / span) * (VIEW_HEIGHT - PADDING * 2);

  const line = values
    .map(
      (value, index) =>
        `${index === 0 ? 'M' : 'L'}${(index * step).toFixed(2)} ${y(value).toFixed(2)}`,
    )
    .join(' ');

  return (
    <svg
      aria-hidden
      role="presentation"
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      className={cn('h-8 w-full', className)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={0.28} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
        </linearGradient>
      </defs>
      <path
        d={`${line} L${VIEW_WIDTH} ${VIEW_HEIGHT} L0 ${VIEW_HEIGHT} Z`}
        fill={`url(#${gradientId})`}
      />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/**
 * One bar per period — the comparison of a few discrete values.
 *
 * The last one is fully opaque, the previous ones recede: on a tile, the question is
 * "how does the current month compare with the others?", not "what was the value for
 * March?".
 */
export function MicroBars({ values, className }: { values: number[]; className?: string }) {
  if (values.length === 0) {
    return <div aria-hidden className={cn('h-8 w-full', className)} />;
  }

  const scale = Math.max(...values.map((value) => Math.abs(value))) || 1;
  const hasNegative = values.some((value) => value < 0);
  // Without negative values, the baseline is the bottom of the frame. Otherwise it
  // moves up to the middle and deficit periods go below it.
  const baseline = hasNegative ? VIEW_HEIGHT / 2 : VIEW_HEIGHT - PADDING;
  const reach = hasNegative ? VIEW_HEIGHT / 2 - PADDING : VIEW_HEIGHT - PADDING * 2;
  const slot = VIEW_WIDTH / values.length;
  const width = slot * 0.62;

  return (
    <svg
      aria-hidden
      role="presentation"
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      className={cn('h-8 w-full', className)}
    >
      {values.map((value, index) => {
        const height = (Math.abs(value) / scale) * reach;

        return (
          <rect
            // biome-ignore lint/suspicious/noArrayIndexKey: a series of values, without identity or reordering
            key={index}
            x={index * slot + (slot - width) / 2}
            y={value < 0 ? baseline : baseline - height}
            width={width}
            height={height}
            className={cn(
              value < 0 ? 'fill-destructive' : 'fill-current',
              index === values.length - 1 ? 'opacity-100' : 'opacity-30',
            )}
          />
        );
      })}
    </svg>
  );
}
