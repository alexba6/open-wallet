'use client';

import type { HealthReport } from '@open-wallet/contracts';
import { Alert, AlertTitle } from '@open-wallet/ui/components/alert';
import { Button } from '@open-wallet/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { cn } from '@open-wallet/ui/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { api } from '@/lib/api-client';
import { queryKeys } from '@/lib/query-keys';

function Indicator({
  label,
  report,
}: {
  label: string;
  report: HealthReport['checks']['database'];
}) {
  const up = report.status === 'up';

  return (
    <li className="flex items-center justify-between gap-4 border-border border-b py-2 last:border-b-0">
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn('size-2 rounded-full', up ? 'bg-success' : 'bg-destructive')}
        />
        {label}
      </span>
      <span className="font-mono text-muted-foreground text-sm">
        {up ? `${report.latencyMs} ms` : (report.message ?? 'unavailable')}
      </span>
    </li>
  );
}

/**
 * End-to-end check of the chain: browser → Next rewrite → Nest → PostgreSQL and Redis,
 * with a client fully typed from the contract.
 *
 * Lives in the settings since the dashboard became a finance screen: Redis latency is a
 * diagnosis, not household news.
 */
export function SystemStatus() {
  const { data, error, isPending, refetch, isFetching } = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => api.health.check(),
    refetchInterval: 15_000,
  });

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>System status</CardTitle>
        <CardAction>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            {isFetching ? 'Checking…' : 'Refresh'}
          </Button>
        </CardAction>
      </CardHeader>

      <CardContent>
        {isPending && <p className="text-muted-foreground text-sm">Querying the API…</p>}

        {error && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>
              API unreachable. Is the infrastructure running? (<code>pnpm infra:up</code>)
            </AlertTitle>
          </Alert>
        )}

        {data && (
          <ul>
            <Indicator label="PostgreSQL" report={data.checks.database} />
            <Indicator label="Redis" report={data.checks.redis} />
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
