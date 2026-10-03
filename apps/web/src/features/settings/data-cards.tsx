'use client';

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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, Download } from 'lucide-react';
import { toast } from 'sonner';
import { useAccounts } from '@/features/accounts/queries';
import { downloadFile, fetchAllTransactions, toCsv, toJson } from '@/features/transactions/export';
import { api } from '@/lib/api-client';
import { todayIso } from '@/lib/format';

/** Accounts removed from the screens — and the only place to bring them back from. */
export function ArchivedAccountsCard() {
  const archived = useAccounts({ includeArchived: true });
  const client = useQueryClient();

  const unarchive = useMutation({
    mutationFn: (id: string) => api.accounts.archive({ id, archived: false }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['accounts'] });
      toast.success('Account unarchived');
    },
  });

  const accounts = (archived.data ?? []).filter((account) => account.isArchived);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Archived accounts</CardTitle>
        <CardDescription>
          Archiving an account removes it from the screens without touching its entries: past
          balances stay right.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {archived.isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : accounts.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No archived accounts</EmptyTitle>
              <EmptyDescription>All your accounts are active.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="divide-y divide-border">
            {accounts.map((account) => (
              <li key={account.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate">{account.name}</span>
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  disabled={unarchive.isPending}
                  onClick={() => unarchive.mutate(account.id)}
                >
                  <ArchiveRestore data-icon="inline-start" />
                  Unarchive
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The full export, without filters — the way out. */
export function ExportCard() {
  const exportAll = async (format: 'csv' | 'json') => {
    const all = await fetchAllTransactions({
      includeDescendants: true,
      statuses: ['POSTED', 'PENDING'],
      sortBy: 'bookedAt',
      order: 'desc',
    });
    const filename = `transactions-completes-${todayIso()}.${format}`;
    if (format === 'csv') {
      downloadFile(toCsv(all), filename, 'text/csv;charset=utf-8');
    } else {
      downloadFile(toJson(all), filename, 'application/json');
    }
    toast.success(`${all.length} transaction${all.length > 1 ? 's' : ''} exported`);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Full export</CardTitle>
        <CardDescription>
          The whole history, without filters — the guarantee that you can take your data elsewhere.
          For a filtered export, the Transactions screen exports the current view.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => exportAll('csv')}>
            <Download data-icon="inline-start" />
            All as CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => exportAll('json')}>
            <Download data-icon="inline-start" />
            All as JSON
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
