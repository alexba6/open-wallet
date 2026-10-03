'use client';

import type { ConnectedApplication } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@open-wallet/ui/components/empty';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { BadgeCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { LoadFailed } from '@/components/load-failed';
import { authErrorMessage } from '@/features/auth/queries';
import { useConnectedApps, useRevokeApp } from '@/features/oauth/queries';
import { SCOPE_SHORT } from '@/features/oauth/scopes';

const DATE_TIME = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short' });

function AppRow({ app }: { app: ConnectedApplication }) {
  const revoke = useRevokeApp();
  // Removing an access is confirmed by a second click, in the row itself: the decision
  // stays in sight, without a dialog box to decipher.
  const [confirming, setConfirming] = useState(false);

  const remove = () => {
    revoke.mutate(app.id, {
      onSuccess: () => toast.success(`Access of ${app.client.name} removed.`),
      onError: (error) => {
        setConfirming(false);
        toast.error(authErrorMessage(error, 'Could not remove the access. Try again.'));
      },
    });
  };

  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{app.client.name}</span>
          {app.client.verifiedIdentity && (
            <BadgeCheck className="size-4 text-muted-foreground" aria-label="Verified identity" />
          )}
        </div>
        <p className="text-muted-foreground text-sm">
          {app.tenantName} · authorized on {DATE_TIME.format(new Date(app.createdAt))}
          {' · '}
          {app.lastUsedAt ? `used on ${DATE_TIME.format(new Date(app.lastUsedAt))}` : 'never used'}
        </p>
        <div className="flex flex-wrap gap-1">
          {app.scopes.map((scope) => (
            <Badge key={scope} variant="outline">
              {SCOPE_SHORT[scope]}
            </Badge>
          ))}
        </div>
      </div>

      <div className="flex shrink-0 gap-2">
        {confirming ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={revoke.isPending}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </Button>
            <Button variant="destructive" size="sm" disabled={revoke.isPending} onClick={remove}>
              {revoke.isPending && <Spinner data-icon="inline-start" />}
              Confirm removal
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Remove access
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * The MCP clients authorized to act for the account, across all households.
 *
 * Removing an access cuts the application off immediately: its tokens are deleted, and
 * it will have to ask for consent again to come back.
 */
export function ConnectedAppsCard() {
  const apps = useConnectedApps();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connected applications</CardTitle>
        <CardDescription>
          The assistants you have authorized to read or modify your data, such as Claude.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {apps.isPending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : apps.isError ? (
          <LoadFailed />
        ) : apps.data.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No connected applications</EmptyTitle>
              <EmptyDescription>
                An application shows up here as soon as you authorize it on the consent screen.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="divide-y divide-border">
            {apps.data.map((app) => (
              <AppRow key={app.id} app={app} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
