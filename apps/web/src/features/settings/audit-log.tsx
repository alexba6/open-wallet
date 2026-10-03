'use client';

import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@open-wallet/ui/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@open-wallet/ui/components/collapsible';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@open-wallet/ui/components/empty';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { api } from '@/lib/api-client';

const ACTION_LABEL: Record<string, string> = {
  CREATE: 'Created',
  UPDATE: 'Modification',
  DELETE: 'Suppression',
  RESTORE: 'Restore',
  VALIDATE: 'Validation',
  REJECT: 'Reject',
  LOGIN: 'Connexion',
};

const ACTION_VARIANT: Record<string, 'secondary' | 'destructive' | 'outline'> = {
  CREATE: 'secondary',
  UPDATE: 'outline',
  DELETE: 'destructive',
};

const DATE_TIME = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short' });

function stringify(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function EntryRow({
  entry,
}: {
  entry: {
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    actorEmail: string | null;
    via: string | null;
    patch: { path: string; from: unknown; value: unknown }[] | null;
    createdAt: string;
  };
}) {
  const hasPatch = (entry.patch?.length ?? 0) > 0;

  return (
    <Collapsible render={<li />} disabled={!hasPatch} className="py-2">
      <CollapsibleTrigger className="flex w-full items-center gap-2 text-left text-sm">
        {hasPatch ? (
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground transition-transform in-data-[panel-open]:rotate-90"
            aria-hidden
          />
        ) : (
          <span className="size-3.5 shrink-0" aria-hidden />
        )}

        <Badge variant={ACTION_VARIANT[entry.action] ?? 'outline'} className="shrink-0">
          {ACTION_LABEL[entry.action] ?? entry.action}
        </Badge>

        <span className="shrink-0 text-muted-foreground">{entry.entityType}</span>
        <span className="truncate text-muted-foreground/70">{entry.actorEmail ?? 'system'}</span>
        {/* An action that went through a connected assistant says so: "mcp · Claude". */}
        {entry.via && (
          <Badge variant="secondary" className="shrink-0">
            {entry.via}
          </Badge>
        )}
        <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
          {DATE_TIME.format(new Date(entry.createdAt))}
        </span>
      </CollapsibleTrigger>

      {hasPatch && (
        <CollapsibleContent
          render={<ul />}
          className="mt-1 ml-8 flex flex-col gap-1 border-border border-l pl-3 text-xs"
        >
          {entry.patch?.map((operation) => (
            <li key={operation.path} className="flex gap-2">
              <span className="font-mono text-muted-foreground">{operation.path}</span>
              <span className="text-muted-foreground/70 line-through">
                {stringify(operation.from)}
              </span>
              <span>→ {stringify(operation.value)}</span>
            </li>
          ))}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

/**
 * The audit log is written on every mutation. "Load more" rather than Previous/Next: a
 * log is read by unrolling it, not page by page.
 */
export function AuditLog() {
  const query = useInfiniteQuery({
    queryKey: ['settings', 'audit'],
    queryFn: ({ pageParam }: { pageParam: string | null }) =>
      api.audit.list({ cursor: pageParam ?? undefined, limit: 30 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const entries = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : entries.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No activity</EmptyTitle>
              <EmptyDescription>The log will fill up with the first change.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="divide-y divide-border">
            {entries.map((entry) => (
              <EntryRow key={entry.id} entry={entry} />
            ))}
          </ul>
        )}

        {query.hasNextPage && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            disabled={query.isFetchingNextPage}
            onClick={() => query.fetchNextPage()}
          >
            {query.isFetchingNextPage && <Spinner data-icon="inline-start" />}
            {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
