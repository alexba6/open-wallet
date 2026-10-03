'use client';

import { cn } from '@open-wallet/ui/lib/utils';
import { useEffect, useState } from 'react';

const RADIUS = 7;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * Ring that empties over a given duration.
 *
 * A CSS transition rather than a JavaScript timer: the countdown is an animation, not a
 * state — showing it should not trigger sixty renders per second. The full ring is
 * painted, then emptied on the next frame; without that one-frame gap, the browser
 * would have no starting state to interpolate from and the ring would jump to empty.
 *
 * Purely indicative, hence hidden from screen readers: the toast text already says what
 * is going to happen, and its button remains reachable from the keyboard.
 */
export function CountdownRing({
  durationMs,
  className,
}: {
  durationMs: number;
  className?: string;
}) {
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setRunning(true));
    });

    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  return (
    <svg
      viewBox="0 0 18 18"
      className={cn('size-4 -rotate-90', className)}
      aria-hidden="true"
      focusable="false"
    >
      <circle
        cx="9"
        cy="9"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        opacity={0.2}
      />
      <circle
        cx="9"
        cy="9"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        style={{
          strokeDashoffset: running ? CIRCUMFERENCE : 0,
          transition: `stroke-dashoffset ${durationMs}ms linear`,
        }}
      />
    </svg>
  );
}
