'use client';

import type { AccountSubtype, AccountWithBalance } from '@open-wallet/contracts';
import { computeNetWorth } from '@open-wallet/domain';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { Checkbox } from '@open-wallet/ui/components/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@open-wallet/ui/components/dropdown-menu';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@open-wallet/ui/components/empty';
import { Field, FieldLabel } from '@open-wallet/ui/components/field';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@open-wallet/ui/components/input-group';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { cn } from '@open-wallet/ui/lib/utils';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, MoreHorizontal, Pencil, Plus, Search, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { BalanceSparkline } from '@/features/analytics/balance-sparkline';
import { api } from '@/lib/api-client';
import { formatCents } from '@/lib/format';
import { PageBody } from '../layout/page-body';
import { PageHeader } from '../layout/page-header';
import { AccountDialog } from './account-dialog';
import { useAccounts } from './queries';

type Group = 'everyday' | 'savings' | 'debts' | 'other';

const GROUP_ORDER: readonly Group[] = ['everyday', 'savings', 'debts', 'other'];
const GROUP_LABEL: Record<Group, string> = {
  everyday: 'Everyday accounts',
  savings: 'Savings & investments',
  debts: 'Debts',
  other: 'Other',
};

/**
 * Grouped by use, not by technical nature (`ASSET`/`LIABILITY`): that is how people
 * think of their accounts, not by the accounting column that files them in the
 * database.
 */
function groupOf(subtype: AccountSubtype | null): Group {
  switch (subtype) {
    case 'CHECKING':
    case 'CASH':
      return 'everyday';
    case 'SAVINGS':
    case 'BROKERAGE':
    case 'LIFE_INSURANCE':
    case 'CRYPTO':
    case 'REAL_ESTATE':
      return 'savings';
    case 'CREDIT_CARD':
    case 'LOAN':
      return 'debts';
    default:
      return 'other';
  }
}

const isRealKind = (
  account: AccountWithBalance,
): account is AccountWithBalance & { kind: 'ASSET' | 'LIABILITY' } =>
  account.kind === 'ASSET' || account.kind === 'LIABILITY';

export function AccountsScreen() {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AccountWithBalance | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState('');
  const client = useQueryClient();

  const accounts = useAccounts({
    kind: ['ASSET', 'LIABILITY'],
    withBalance: true,
    includeArchived: showArchived,
  });

  const archive = useMutation({
    mutationFn: (input: { id: string; archived: boolean }) => api.accounts.archive(input),
    onSuccess: (_, variables) => {
      void client.invalidateQueries({ queryKey: ['accounts'] });
      toast.success(variables.archived ? 'Account archived' : 'Account unarchived');
    },
  });

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) {
      return accounts.data ?? [];
    }
    return (accounts.data ?? []).filter(
      (account) =>
        account.name.toLowerCase().includes(query) ||
        account.institution?.toLowerCase().includes(query),
    );
  }, [accounts.data, search]);

  const grouped = useMemo(() => {
    const map = new Map<Group, AccountWithBalance[]>();
    for (const account of filtered) {
      const group = groupOf(account.subtype);
      map.set(group, [...(map.get(group) ?? []), account]);
    }
    return map;
  }, [filtered]);

  const realAccounts = (accounts.data ?? []).filter(isRealKind);
  const total = computeNetWorth(realAccounts);

  return (
    <>
      <PageHeader
        title="Accounts"
        // A single action level with the title. The label shortens below `sm`: the full
        // "New account" did not leave the title its ten rem, and the action wrapped to
        // the next line.
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus data-icon="inline-start" />
            New<span className="max-sm:hidden"> account</span>
          </Button>
        }
      />

      {/* The toolbar of the list — not the header's business: showing archived accounts
          is a display setting, not an action. Below `sm`, the search takes the full
          width and the checkbox goes underneath. */}
      <div className="flex flex-col gap-3 border-border border-b px-4 py-3 sm:flex-row sm:items-center sm:px-6">
        <InputGroup className="sm:min-w-56 sm:max-w-sm sm:flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search for an account…"
            aria-label="Search for an account"
          />
        </InputGroup>

        <Field orientation="horizontal" className="w-auto shrink-0">
          <Checkbox
            id="acc-show-archived"
            checked={showArchived}
            onCheckedChange={(checked) => setShowArchived(checked === true)}
          />
          <FieldLabel htmlFor="acc-show-archived" className="font-normal text-muted-foreground">
            Archived accounts
          </FieldLabel>
        </Field>
      </div>

      <PageBody>
        {accounts.isPending && (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 4 }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton
              <Skeleton key={index} className="h-16 w-full" />
            ))}
          </div>
        )}

        {accounts.data?.length === 0 && (
          <Empty className="border border-border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Wallet />
              </EmptyMedia>
              <EmptyTitle>No accounts</EmptyTitle>
              <EmptyDescription>
                Create your checking account to start recording expenses.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setOpen(true)}>
                <Plus data-icon="inline-start" />
                Create an account
              </Button>
            </EmptyContent>
          </Empty>
        )}

        {accounts.data && accounts.data.length > 0 && (
          <>
            {/* The answer to the question one opens this screen with, at the top rather
                than at the bottom of the page — as on an account's page, where the
                balance comes first. */}
            <div className="mb-6">
              <p className="text-muted-foreground text-sm">Net worth</p>
              <p className="font-semibold text-3xl tabular-nums tracking-tight">
                {formatCents(total.netCents)}
              </p>
            </div>

            <div className="flex flex-col gap-6">
              {GROUP_ORDER.filter((group) => (grouped.get(group)?.length ?? 0) > 0).map((group) => {
                const items = grouped.get(group) ?? [];
                const subtotal = computeNetWorth(items.filter(isRealKind));

                return (
                  <section key={group}>
                    <div className="mb-2 flex items-center justify-between gap-3 px-1">
                      <h2 className="font-medium text-muted-foreground text-sm">
                        {GROUP_LABEL[group]}
                      </h2>
                      <span className="text-muted-foreground text-sm tabular-nums">
                        {formatCents(subtotal.netCents)}
                      </span>
                    </div>

                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {items.map((account) => (
                        <li
                          key={account.id}
                          className="flex items-center justify-between gap-3 px-4 py-3 sm:gap-4"
                        >
                          <div className="min-w-0">
                            <Link
                              href={`/accounts/${account.id}`}
                              className="flex items-center gap-2 font-medium hover:underline"
                            >
                              <span className="truncate">{account.name}</span>
                              {account.kind === 'LIABILITY' && (
                                <Badge variant="secondary">debt</Badge>
                              )}
                              {account.isArchived && <Badge variant="outline">archived</Badge>}
                            </Link>
                            {/* No filler dash: an empty line under the name reads as
                                missing data, whereas an account without an institution
                                is perfectly normal. */}
                            {account.institution && (
                              <p className="truncate text-muted-foreground text-sm">
                                {account.institution}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-3 sm:gap-4">
                            {/* The curve is a reading detail: on a phone it would take
                                the amount's place. */}
                            <span className="max-sm:hidden">
                              <BalanceSparkline accountId={account.id} />
                            </span>

                            <span
                              className={cn(
                                'text-right tabular-nums sm:w-24',
                                account.balanceCents < 0 && 'text-destructive',
                              )}
                            >
                              {formatCents(account.balanceCents)}
                            </span>

                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={<Button variant="ghost" size="icon" aria-label="Actions" />}
                              >
                                <MoreHorizontal />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => setEditing(account)}>
                                  <Pencil />
                                  Rename
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() =>
                                    archive.mutate({
                                      id: account.id,
                                      archived: !account.isArchived,
                                    })
                                  }
                                >
                                  <ArchiveRestore />
                                  {account.isArchived ? 'Unarchive' : 'Archive'}
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}

              {filtered.length === 0 && (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Search />
                    </EmptyMedia>
                    <EmptyTitle>No matching account</EmptyTitle>
                    <EmptyDescription>Try another name or institution.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
            </div>
          </>
        )}
      </PageBody>

      <AccountDialog open={open} onOpenChange={setOpen} />
      <AccountDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        account={editing}
      />
    </>
  );
}
