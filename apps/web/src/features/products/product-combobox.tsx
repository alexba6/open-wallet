'use client';

import { normalizeProductLabel } from '@open-wallet/domain';
import { Button } from '@open-wallet/ui/components/button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@open-wallet/ui/components/command';
import { Popover, PopoverContent, PopoverTrigger } from '@open-wallet/ui/components/popover';
import { ChevronsUpDown, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useProducts } from './queries';

/** Known product, or a label the API will match — and create if needed — when saving. */
export type ProductChoice =
  | { productId: string; label: string }
  | { productId: null; label: string };

/**
 * Autocompletion of a product from the catalogue.
 *
 * Nothing is created until the expense is saved: a "Create" chosen then abandoned
 * leaves no orphan product behind.
 */
export function ProductCombobox({
  id,
  value,
  onChange,
  invalid,
  allowCreate = true,
  excludeId,
}: {
  id?: string;
  value: ProductChoice | null;
  onChange: (choice: ProductChoice) => void;
  invalid?: boolean;
  /** False: only an existing product can be chosen (merging, for example). */
  allowCreate?: boolean;
  /** Product not to offer — the one being merged cannot be its own target. */
  excludeId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 200);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setDebounced('');
    }
  }, [open]);

  const products = useProducts({ search: debounced, limit: 20 }, open);

  const candidates = (products.data ?? []).filter((product) => product.id !== excludeId);
  const typed = query.trim();
  const typedKey = normalizeProductLabel(typed);
  const exists = (products.data ?? []).some(
    (product) => normalizeProductLabel(product.canonicalLabel) === typedKey,
  );

  const choose = (choice: ProductChoice) => {
    onChange(choice);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            aria-invalid={invalid || undefined}
            className="w-full min-w-0 justify-between font-normal"
          />
        }
      >
        <span className={value ? 'truncate' : 'truncate text-muted-foreground'}>
          {value?.label ?? 'Choose a product…'}
        </span>
        <ChevronsUpDown className="opacity-50" aria-hidden />
      </PopoverTrigger>

      <PopoverContent align="start" className="w-(--anchor-width) min-w-72 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={allowCreate ? 'Search for or create a product…' : 'Search for a product…'}
          />
          <CommandList>
            <CommandEmpty>
              {products.isFetching
                ? 'Searching…'
                : allowCreate
                  ? 'Type a label to create a product.'
                  : 'No products.'}
            </CommandEmpty>

            {candidates.map((product) => (
              <CommandItem
                key={product.id}
                value={product.id}
                onSelect={() => choose({ productId: product.id, label: product.canonicalLabel })}
              >
                <span className="truncate">{product.canonicalLabel}</span>
                {product.purchaseCount > 0 && (
                  <span className="ml-auto shrink-0 text-muted-foreground text-xs">
                    {product.purchaseCount} purchase{product.purchaseCount > 1 ? 's' : ''}
                  </span>
                )}
              </CommandItem>
            ))}

            {allowCreate && typedKey && !exists && (
              <CommandItem
                value={`create:${typed}`}
                onSelect={() => choose({ productId: null, label: typed })}
              >
                <Plus aria-hidden />
                <span className="truncate">Create “{typed}”</span>
              </CommandItem>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
