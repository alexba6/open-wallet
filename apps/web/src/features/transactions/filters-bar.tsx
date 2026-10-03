'use client';

import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { Input } from '@open-wallet/ui/components/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@open-wallet/ui/components/input-group';
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { flattenCategories, useCategoryTree, useRealAccounts } from '../accounts/queries';
import type { useTransactionFilters } from './use-filters';

export function FiltersBar({ filters }: { filters: ReturnType<typeof useTransactionFilters> }) {
  const { raw, setRaw, activeCount, reset } = filters;
  const accounts = useRealAccounts();
  const categories = useCategoryTree();
  const flat = flattenCategories(categories.data);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" puts the cursor in the search, as everywhere else.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.matches('input, textarea, select, [contenteditable]');

      if (event.key === '/' && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    /*
     * Below `sm`, one line per kind of filter: the search across the full width, then
     * the period, then account and category. Stacked as they came by a plain
     * `flex-wrap`, the fields landed anywhere depending on label length — a date field
     * alone at the end of a line, the search cut in two. From `sm` up everything
     * returns to a single line, and the intermediate groups cost nothing there.
     */
    <div className="flex flex-col gap-2 border-border border-b px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:px-6">
      <InputGroup className="sm:min-w-56 sm:flex-1">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          ref={searchRef}
          value={raw.q}
          onChange={(event) => setRaw({ q: event.target.value || null })}
          placeholder="Search…  (/)"
          aria-label="Search in descriptions"
        />
      </InputGroup>

      <div className="flex items-center gap-2">
        <Input
          type="date"
          className="min-w-0 flex-1 sm:w-auto sm:flex-initial"
          value={raw.from ?? ''}
          onChange={(event) => setRaw({ from: event.target.value || null })}
          aria-label="Start date"
        />
        <span className="shrink-0 text-muted-foreground text-sm">→</span>
        <Input
          type="date"
          className="min-w-0 flex-1 sm:w-auto sm:flex-initial"
          value={raw.to ?? ''}
          onChange={(event) => setRaw({ to: event.target.value || null })}
          aria-label="End date"
        />
      </div>

      <div className="flex items-center gap-2">
        <NativeSelect
          className="min-w-0 flex-1 sm:w-auto sm:flex-initial"
          value={raw.accounts[0] ?? ''}
          onChange={(event) => setRaw({ accounts: event.target.value ? [event.target.value] : [] })}
          aria-label="Filter by account"
        >
          <NativeSelectOption value="">All accounts</NativeSelectOption>
          {accounts.data?.map((account) => (
            <NativeSelectOption key={account.id} value={account.id}>
              {account.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>

        <NativeSelect
          className="min-w-0 flex-1 sm:w-auto sm:flex-initial"
          value={raw.categories[0] ?? ''}
          onChange={(event) =>
            setRaw({ categories: event.target.value ? [event.target.value] : [] })
          }
          aria-label="Filter by category"
        >
          <NativeSelectOption value="">All categories</NativeSelectOption>
          {flat.map((category) => (
            <NativeSelectOption key={category.id} value={category.id}>
              {' '.repeat(category.depth * 3)}
              {category.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>

      {activeCount > 0 && (
        <Button variant="ghost" size="sm" className="self-end sm:self-center" onClick={reset}>
          <X data-icon="inline-start" />
          Clear
          <Badge variant="secondary">{activeCount}</Badge>
        </Button>
      )}
    </div>
  );
}
