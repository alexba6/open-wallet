'use client';

import type { AccountKind, AccountNode, CategoryTotal } from '@open-wallet/contracts';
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
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronsDownUp, ChevronsUpDown, Plus, Search, Tags } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useCategoryTotals } from '@/features/analytics/queries';
import { type RangePreset, useDateRange } from '@/features/analytics/use-date-range';
import { api } from '@/lib/api-client';
import { formatCents } from '@/lib/format';
import { useCategoryTree } from '../accounts/queries';
import { PageBody } from '../layout/page-body';
import { PageHeader } from '../layout/page-header';
import { CategoryDialog } from './category-dialog';
import { CategoryRow, type CategoryRowActions } from './category-row';
import {
  type CategorySort,
  collectBranchIds,
  countCategories,
  filterCategories,
  sortCategories,
  sumSection,
} from './category-tree';

const PERIODS: { value: RangePreset; label: string }[] = [
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: '6m', label: 'Last 6 months' },
  { value: '12m', label: 'Last 12 months' },
];

/** What the creation dialog needs to know before opening. */
interface Creating {
  kind: AccountKind;
  parent: AccountNode | null;
}

export function CategoriesScreen() {
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<CategorySort>('amount');
  const [creating, setCreating] = useState<Creating | null>(null);
  const [editing, setEditing] = useState<AccountNode | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const range = useDateRange();
  const categories = useCategoryTree(showArchived);
  const totals = useCategoryTotals({ from: range.from, to: range.to });
  const client = useQueryClient();

  // "/" puts the cursor in the search, as on Transactions.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === '/' && !target?.matches('input, textarea, select, [contenteditable]')) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const archive = useMutation({
    mutationFn: (input: { id: string; archived: boolean }) => api.accounts.archive(input),
    onSuccess: (_, variables) => {
      void client.invalidateQueries({ queryKey: ['categories'] });
      toast.success(variables.archived ? 'Category archived' : 'Category unarchived');
    },
    onError: () => toast.error('Action failed'),
  });

  const tree = useMemo(
    () => sortCategories(filterCategories(categories.data ?? [], search), sort, totals.data),
    [categories.data, search, sort, totals.data],
  );

  const expenses = tree.filter((node) => node.kind === 'EXPENSE');
  const incomes = tree.filter((node) => node.kind === 'INCOME');

  // The roots open on first render; the explicit state is only born on the first click,
  // which avoids having to seed it from an effect.
  const rootIds = useMemo(() => new Set(tree.map((node) => node.id)), [tree]);
  const [openIds, setOpenIds] = useState<Set<string> | null>(null);
  const branchIds = useMemo(() => collectBranchIds(tree), [tree]);
  // A search expands automatically: hiding the path to a result that was found would
  // amount to not having found it.
  const open = search.trim() ? branchIds : (openIds ?? rootIds);
  const allExpanded = [...branchIds].every((id) => open.has(id));

  const setOpen = (id: string, next: boolean) => {
    setOpenIds((current) => {
      const copy = new Set(current ?? rootIds);
      if (next) {
        copy.add(id);
      } else {
        copy.delete(id);
      }
      return copy;
    });
  };

  const actions: CategoryRowActions = {
    onEdit: setEditing,
    onArchive: (node) => archive.mutate({ id: node.id, archived: !node.isArchived }),
    onAddChild: (node) => setCreating({ kind: node.kind, parent: node }),
  };

  /** The link carries the displayed period: the counter and the list agree. */
  const hrefFor = (id: string) =>
    `/transactions?categories=${id}&from=${range.from}&to=${range.to}`;

  const isEmpty = categories.data?.length === 0;
  const noMatch = !isEmpty && tree.length === 0;

  return (
    <>
      <PageHeader
        title="Categories"
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button />}>
              <Plus data-icon="inline-start" />
              New category
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setCreating({ kind: 'EXPENSE', parent: null })}>
                Expense
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setCreating({ kind: 'INCOME', parent: null })}>
                Income
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-border border-b px-4 py-3 sm:px-6">
        <InputGroup className="min-w-56 flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search for a category…  (/)"
            aria-label="Search for a category"
          />
        </InputGroup>

        <NativeSelect
          className="w-auto"
          aria-label="Period of the amounts"
          value={range.activePreset ?? ''}
          onChange={(event) => range.setPreset(event.target.value as RangePreset)}
        >
          {range.activePreset === null && (
            <NativeSelectOption value="">Custom period</NativeSelectOption>
          )}
          {PERIODS.map((period) => (
            <NativeSelectOption key={period.value} value={period.value}>
              {period.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>

        <NativeSelect
          className="w-auto"
          aria-label="Order of the categories"
          value={sort}
          onChange={(event) => setSort(event.target.value as CategorySort)}
        >
          <NativeSelectOption value="amount">By amount</NativeSelectOption>
          <NativeSelectOption value="name">By name</NativeSelectOption>
        </NativeSelect>

        <Button
          variant="outline"
          onClick={() => setOpenIds(allExpanded ? new Set() : new Set(branchIds))}
          disabled={branchIds.size === 0 || search.trim() !== ''}
        >
          {allExpanded ? <ChevronsDownUp /> : <ChevronsUpDown />}
          {allExpanded ? 'Collapse all' : 'Expand all'}
        </Button>

        <Field orientation="horizontal" className="w-auto">
          <Checkbox
            id="cat-show-archived"
            checked={showArchived}
            onCheckedChange={(checked) => setShowArchived(checked === true)}
          />
          <FieldLabel htmlFor="cat-show-archived" className="font-normal text-muted-foreground">
            Archived
          </FieldLabel>
        </Field>
      </div>

      <PageBody>
        {categories.isPending ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 10 }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton
              <Skeleton key={index} className="h-9 w-full" />
            ))}
          </div>
        ) : isEmpty ? (
          <Empty className="border border-border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Tags />
              </EmptyMedia>
              <EmptyTitle>No categories</EmptyTitle>
              <EmptyDescription>
                Create your spending categories so that your transactions have somewhere to go.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setCreating({ kind: 'EXPENSE', parent: null })}>
                <Plus data-icon="inline-start" />
                Create a category
              </Button>
            </EmptyContent>
          </Empty>
        ) : noMatch ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Search />
              </EmptyMedia>
              <EmptyTitle>No matching category</EmptyTitle>
              <EmptyDescription>Try another name.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex flex-col gap-8">
            <CategorySection
              title="Expenses"
              nodes={expenses}
              totals={totals.data}
              hrefFor={hrefFor}
              openIds={open}
              onOpenChange={setOpen}
              actions={actions}
            />
            <CategorySection
              title="Income"
              nodes={incomes}
              totals={totals.data}
              hrefFor={hrefFor}
              openIds={open}
              onOpenChange={setOpen}
              actions={actions}
            />
          </div>
        )}
      </PageBody>

      <CategoryDialog
        open={creating !== null}
        onOpenChange={(next) => !next && setCreating(null)}
        initialKind={creating?.kind}
        initialParent={creating?.parent}
      />
      <CategoryDialog
        open={editing !== null}
        onOpenChange={(next) => !next && setEditing(null)}
        category={editing}
      />
    </>
  );
}

function CategorySection({
  title,
  nodes,
  totals,
  hrefFor,
  openIds,
  onOpenChange,
  actions,
}: {
  title: string;
  nodes: AccountNode[];
  totals: Map<string, CategoryTotal> | undefined;
  hrefFor: (id: string) => string;
  openIds: Set<string>;
  onOpenChange: (id: string, open: boolean) => void;
  actions: CategoryRowActions;
}) {
  if (nodes.length === 0) {
    return null;
  }

  const sectionCents = Math.abs(sumSection(nodes, totals));

  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="font-medium text-muted-foreground text-sm uppercase tracking-wide">
          {title}
          <span className="ml-2 normal-case tracking-normal">{countCategories(nodes)}</span>
        </h2>
        <span className="font-medium tabular-nums">{formatCents(sectionCents)}</span>
      </div>

      <div className="overflow-hidden rounded-lg border border-border">
        {/* The column captions: without them, "12" to the right of an amount does not
            read as a number of transactions. */}
        <div className="flex items-center gap-2 border-border border-b bg-muted/40 px-3 py-1.5 text-muted-foreground text-xs">
          <span className="flex-1">Category</span>
          <span className="hidden w-16 sm:block lg:w-24">Share</span>
          <span className="w-28 text-right">Amount</span>
          <span className="hidden w-20 text-right md:block">Transactions</span>
          <span className="size-7 shrink-0" aria-hidden />
        </div>

        <ul className="py-1">
          {nodes.map((node) => (
            <CategoryRow
              key={node.id}
              node={node}
              depth={0}
              inheritedColor={null}
              totals={totals}
              sectionCents={sectionCents}
              hrefFor={hrefFor}
              openIds={openIds}
              onOpenChange={onOpenChange}
              {...actions}
            />
          ))}
        </ul>
      </div>
    </section>
  );
}
