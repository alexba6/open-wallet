'use client';

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
} from '@open-wallet/ui/components/command';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  FolderTree,
  LayoutDashboard,
  LineChart,
  PiggyBank,
  Settings,
  ShoppingBasket,
  Wallet,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { flattenCategories, useCategoryTree, useRealAccounts } from '@/features/accounts/queries';
import { api } from '@/lib/api-client';
import { formatCents, formatIsoDate } from '@/lib/format';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/accounts', label: 'Accounts', icon: Wallet },
  { href: '/categories', label: 'Categories', icon: FolderTree },
  { href: '/products', label: 'Products', icon: ShoppingBasket },
  { href: '/budgets', label: 'Budgets', icon: PiggyBank },
  { href: '/analysis', label: 'Analysis', icon: LineChart },
  { href: '/settings', label: 'Settings', icon: Settings },
];

/**
 * Global search — ⌘K or Ctrl+K, from anywhere in the application.
 *
 * Navigation, accounts and categories are filtered on data already in the cache (short
 * lists, `Command` handles them very well on its own). Transactions are never all
 * loaded: their search is therefore a request, from two characters on and with a short
 * delay — no need to query the API on every keystroke.
 */
export function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  const accounts = useRealAccounts();
  const categories = useCategoryTree();
  const flatCategories = flattenCategories(categories.data);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    // The sidebar's "Search…" button triggers this event rather than simulating a
    // keyboard shortcut — more honest about what it really does.
    const onOpenRequest = () => setOpen(true);

    window.addEventListener('keydown', onKey);
    window.addEventListener('open-search', onOpenRequest);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('open-search', onOpenRequest);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setDebounced('');
    }
  }, [open]);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const transactions = useQuery({
    queryKey: ['search', 'transactions', debounced],
    queryFn: () =>
      api.transactions.list({
        search: debounced,
        limit: 5,
        statuses: ['POSTED', 'PENDING'],
        includeDescendants: true,
        sortBy: 'bookedAt',
        order: 'desc',
      }),
    enabled: debounced.trim().length >= 2,
  });

  // Same principle as transactions: the catalogue is never loaded in full, and the API
  // also finds a product under its other names.
  const products = useQuery({
    queryKey: ['search', 'products', debounced],
    queryFn: () => api.products.list({ search: debounced, limit: 5 }),
    enabled: debounced.trim().length >= 2,
  });

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return accounts.data ?? [];
    }
    return (accounts.data ?? []).filter(
      (account) =>
        account.name.toLowerCase().includes(q) || account.institution?.toLowerCase().includes(q),
    );
  }, [accounts.data, query]);

  const filteredCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [];
    }
    return flatCategories.filter((category) => category.label.toLowerCase().includes(q));
  }, [flatCategories, query]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Search"
      description="Navigate, find an account, a category, a product or a transaction"
    >
      <Command shouldFilter={false}>
        <CommandInput
          value={query}
          onValueChange={setQuery}
          placeholder="Navigate, look for an account, category, product or transaction…"
        />

        <div className="max-h-96 overflow-y-auto p-1">
          <CommandGroup heading="Navigation">
            {NAV_ITEMS.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())).map(
              (item) => {
                const Icon = item.icon;
                return (
                  <CommandItem key={item.href} onSelect={() => go(item.href)}>
                    <Icon aria-hidden />
                    {item.label}
                  </CommandItem>
                );
              },
            )}
          </CommandGroup>

          {filteredAccounts.length > 0 && (
            <CommandGroup heading="Accounts">
              {filteredAccounts.map((account) => (
                <CommandItem key={account.id} onSelect={() => go(`/accounts/${account.id}`)}>
                  <Wallet aria-hidden />
                  {account.name}
                  <span className="ml-auto text-muted-foreground text-xs">
                    {account.institution}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {filteredCategories.length > 0 && (
            <CommandGroup heading="Categories">
              {filteredCategories.slice(0, 8).map((category) => (
                <CommandItem
                  key={category.id}
                  onSelect={() => go(`/transactions?categories=${category.id}`)}
                >
                  <FolderTree aria-hidden />
                  {category.label}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {debounced.trim().length >= 2 && (products.data?.length ?? 0) > 0 && (
            <CommandGroup heading="Products">
              {products.data?.map((product) => (
                <CommandItem key={product.id} onSelect={() => go(`/products/${product.id}`)}>
                  <ShoppingBasket aria-hidden />
                  <span className="truncate">{product.canonicalLabel}</span>
                  {product.lastPurchase && (
                    <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
                      {formatCents(product.lastPurchase.unitPriceCents)} ·{' '}
                      {formatIsoDate(product.lastPurchase.observedAt)}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {debounced.trim().length >= 2 && (
            <CommandGroup heading="Transactions">
              {transactions.isFetching && (
                <p className="px-2 py-1.5 text-muted-foreground text-xs">Searching…</p>
              )}
              {!transactions.isFetching && transactions.data?.items.length === 0 && (
                <CommandEmpty>No transactions.</CommandEmpty>
              )}
              {transactions.data?.items.map((transaction) => (
                <CommandItem
                  key={transaction.id}
                  onSelect={() =>
                    go(`/transactions?q=${encodeURIComponent(transaction.description)}`)
                  }
                >
                  <ArrowLeftRight aria-hidden />
                  <span className="truncate">{transaction.description}</span>
                  <span className="ml-auto shrink-0 text-muted-foreground text-xs tabular-nums">
                    {formatIsoDate(transaction.bookedAt)} · {formatCents(transaction.amountCents)}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </div>
      </Command>
    </CommandDialog>
  );
}
