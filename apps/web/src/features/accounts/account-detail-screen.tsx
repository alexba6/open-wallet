'use client';

import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@open-wallet/ui/components/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@open-wallet/ui/components/empty';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, ArrowLeft, Pencil, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { AccountBalanceChart } from '@/features/analytics/account-balance-chart';
import { useAccountBalance } from '@/features/analytics/queries';
import { ReconciliationPanel } from '@/features/reconciliation/reconciliation-panel';
import { api } from '@/lib/api-client';
import { formatCents } from '@/lib/format';
import { PageBody } from '../layout/page-body';
import { PageHeader } from '../layout/page-header';
import { AccountDialog } from './account-dialog';
import { useAccount } from './queries';

export function AccountDetailScreen({ accountId }: { accountId: string }) {
  const account = useAccount(accountId);
  const balance = useAccountBalance(accountId);
  const [editing, setEditing] = useState(false);
  const client = useQueryClient();

  const archive = useMutation({
    mutationFn: (archived: boolean) => api.accounts.archive({ id: accountId, archived }),
    onSuccess: (_, archived) => {
      void client.invalidateQueries({ queryKey: ['accounts'] });
      toast.success(archived ? 'Account archived' : 'Account unarchived');
    },
  });

  if (account.isPending) {
    return (
      <div className="p-4 sm:p-6">
        <Skeleton className="h-8 w-64" />
      </div>
    );
  }

  if (!account.data) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <EmptyTitle>Account not found</EmptyTitle>
          <EmptyDescription>It may have been deleted from another tab.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const data = account.data;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {data.name}
            {/* The institution is not a gloss, it is the piece of data that tells two
                accounts with the same name apart: it follows the title. */}
            {data.institution && (
              <span className="truncate font-normal text-base text-muted-foreground">
                {data.institution}
              </span>
            )}
            {data.kind === 'LIABILITY' && <Badge variant="secondary">debt</Badge>}
            {data.isArchived && <Badge variant="outline">archived</Badge>}
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              <Pencil data-icon="inline-start" />
              Rename
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => archive.mutate(!data.isArchived)}
              disabled={archive.isPending}
            >
              {archive.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <ArchiveRestore data-icon="inline-start" />
              )}
              {data.isArchived ? 'Unarchive' : 'Archive'}
            </Button>
          </div>
        }
      />

      <PageBody>
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 mb-4 text-muted-foreground"
          render={<Link href="/accounts" />}
          nativeButton={false}
        >
          <ArrowLeft data-icon="inline-start" />
          All accounts
        </Button>

        <p className="mb-4 font-semibold text-3xl tabular-nums tracking-tight">
          {formatCents(data.balanceCents)}
        </p>

        <Card>
          <CardHeader>
            <CardTitle>Balance — last twelve months</CardTitle>
          </CardHeader>
          <CardContent>
            {balance.isPending ? (
              <Skeleton className="h-56 w-full" />
            ) : (
              <AccountBalanceChart points={balance.data ?? []} />
            )}
          </CardContent>
        </Card>

        <div className="mt-4">
          <ReconciliationPanel accountId={accountId} />
        </div>
      </PageBody>

      <AccountDialog open={editing} onOpenChange={setEditing} account={data} />
    </>
  );
}
