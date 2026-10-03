import { Alert, AlertTitle } from '@open-wallet/ui/components/alert';
import { cn } from '@open-wallet/ui/lib/utils';
import { TriangleAlert } from 'lucide-react';

/**
 * What a panel shows when its request failed.
 *
 * Without it, a `?? 0` or a `data ?? []` silently turns an outage into data: tiles at
 * zero, an "empty" list inviting you to create what already exists. A panel that could
 * not load must say so, and say it the same way everywhere — hence the single wording.
 */
export function LoadFailed({ className }: { className?: string }) {
  return (
    <Alert variant="destructive" className={cn(className)}>
      <TriangleAlert />
      <AlertTitle>Could not load. Is the API running?</AlertTitle>
    </Alert>
  );
}
