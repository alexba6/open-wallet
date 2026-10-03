'use client';

import type { TransactionDetail } from '@open-wallet/contracts';
import { Button } from '@open-wallet/ui/components/button';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CountdownRing } from '@/components/countdown-ring';
import { api } from '@/lib/api-client';

/**
 * The grace period left to change one's mind, before the request leaves.
 *
 * Long enough to catch a slip, short enough for the row not to stay in limbo: it is the
 * delay mail applications use.
 */
const UNDO_DELAY_MS = 5_000;

interface Promised {
  timer: ReturnType<typeof setTimeout>;
  toastId: string | number;
  /** Actually sends the deletion. Called by the timer, or on unmount. */
  commit: () => void;
}

/**
 * Deferred deletion, with an undo window.
 *
 * The row disappears right away but nothing is sent: the request leaves after {@link
 * UNDO_DELAY_MS}, and "Undo" defuses it before it goes. Nothing therefore needs undoing
 * on the server side — which is what sets this approach apart from a deletion followed
 * by a restoration, which would replay a write and leave two entries in the audit log.
 *
 * Hidden identifiers are never removed from the set: once the deletion is confirmed,
 * the row does not come back — and the set dies with the screen.
 */
export function useDeferredDelete() {
  const client = useQueryClient();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const promised = useRef(new Map<string, Promised>());

  const unhide = useCallback((id: string) => {
    setHidden((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);

  const commit = useCallback(
    async (transaction: TransactionDetail) => {
      promised.current.delete(transaction.id);

      try {
        await api.transactions.remove({ id: transaction.id });
        // The same invalidations as the classic mutation: the list and the balances,
        // both made obsolete by one transaction less.
        void client.invalidateQueries({ queryKey: ['transactions'] });
        void client.invalidateQueries({ queryKey: ['accounts'] });
      } catch {
        unhide(transaction.id);
        toast.error(`“${transaction.description}” could not be deleted`);
      }
    },
    [client, unhide],
  );

  const cancel = useCallback(
    (id: string) => {
      const entry = promised.current.get(id);
      if (!entry) {
        return;
      }

      clearTimeout(entry.timer);
      promised.current.delete(id);
      toast.dismiss(entry.toastId);
      unhide(id);
    },
    [unhide],
  );

  const remove = useCallback(
    (transaction: TransactionDetail) => {
      setHidden((current) => new Set(current).add(transaction.id));

      const send = () => {
        void commit(transaction);
      };

      // A hand-drawn toast rather than the default template: it needs room for the
      // ring, for a second line explaining the grace period, and for a real button —
      // sonner's action link is too discreet for what is asked here, changing one's
      // mind within five seconds.
      const toastId = toast.custom(
        () => (
          <div className="flex w-full items-center gap-3 rounded-lg border border-border bg-popover px-4 py-3.5 text-popover-foreground shadow-lg">
            <CountdownRing
              durationMs={UNDO_DELAY_MS}
              className="size-5 text-[var(--category-blue)]"
            />

            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-sm">“{transaction.description}” deleted</p>
              <p className="text-muted-foreground text-xs">You can still undo.</p>
            </div>

            {/* Taller than the design system's sizes: it is the only recovery gesture of
                the screen, and it is often made with a finger — 44 px is the touch
                target below which people miss. */}
            <Button
              variant="outline"
              className="h-11 shrink-0 px-4"
              onClick={() => cancel(transaction.id)}
            >
              Undo
            </Button>
          </div>
        ),
        { duration: UNDO_DELAY_MS },
      );

      promised.current.set(transaction.id, {
        timer: setTimeout(send, UNDO_DELAY_MS),
        toastId,
        commit: send,
      });
    },
    [cancel, commit],
  );

  // Leaving the screen cancels nothing: what was promised leaves immediately, like a
  // letter already dropped in the box. The opposite — abandoning pending deletions —
  // would bring back rows that were seen disappearing, with no way left to understand
  // why.
  useEffect(() => {
    const inFlight = promised.current;

    return () => {
      for (const entry of inFlight.values()) {
        clearTimeout(entry.timer);
        toast.dismiss(entry.toastId);
        entry.commit();
      }
      inFlight.clear();
    };
  }, []);

  return { hidden, remove };
}
