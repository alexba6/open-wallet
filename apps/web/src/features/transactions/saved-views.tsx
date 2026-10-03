'use client';

import type { SavedViewFilters } from '@open-wallet/contracts';
import { Button } from '@open-wallet/ui/components/button';
import { Field, FieldGroup, FieldLabel } from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { Popover, PopoverContent, PopoverTrigger } from '@open-wallet/ui/components/popover';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookmarkPlus, Star, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import type { useTransactionFilters } from './use-filters';

const KEY = ['saved-views'] as const;

/**
 * Saved views.
 *
 * Without saving, the same filter gets rebuilt every week. What is stored is the state
 * of the URL — so restoring a view comes down to rewriting the URL.
 */
export function SavedViews({ filters }: { filters: ReturnType<typeof useTransactionFilters> }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');

  const views = useQuery({ queryKey: KEY, queryFn: () => api.savedViews.list({}) });

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: KEY });
  };

  const create = useMutation({
    mutationFn: (input: Parameters<typeof api.savedViews.create>[0]) =>
      api.savedViews.create(input),
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.savedViews.remove({ id }),
    onSuccess: invalidate,
  });

  const apply = (saved: SavedViewFilters) => {
    filters.setRaw({
      from: saved.from ?? null,
      to: saved.to ?? null,
      q: saved.q ?? '',
      accounts: saved.accounts ?? [],
      categories: saved.categories ?? [],
      sort: saved.sort ?? 'bookedAt',
      order: saved.order ?? 'desc',
    });
  };

  const save = async () => {
    if (!name.trim()) {
      return;
    }

    await create.mutateAsync({
      name: name.trim(),
      isPinned: true,
      shared: false,
      filters: {
        from: filters.raw.from,
        to: filters.raw.to,
        q: filters.raw.q || undefined,
        accounts: filters.raw.accounts,
        categories: filters.raw.categories,
        sort: filters.raw.sort,
        order: filters.raw.order,
      },
    });

    toast.success(`View “${name.trim()}” saved`);
    setName('');
    setOpen(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {views.data?.map((view) => (
        <span key={view.id} className="group inline-flex items-center">
          <Button variant="secondary" size="sm" onClick={() => apply(view.filters)}>
            <Star data-icon="inline-start" />
            {view.name}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete view ${view.name}`}
            className="size-7 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
            onClick={() => remove.mutate(view.id)}
          >
            <X />
          </Button>
        </span>
      ))}

      {filters.activeCount > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button variant="ghost" size="sm">
                <BookmarkPlus data-icon="inline-start" />
                Save view
              </Button>
            }
          />
          <PopoverContent className="w-72">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="view-name">View name</FieldLabel>
                  <Input
                    id="view-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="This month’s groceries"
                    autoFocus
                  />
                </Field>
                <Button type="submit" size="sm" disabled={create.isPending || !name.trim()}>
                  Save
                </Button>
              </FieldGroup>
            </form>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
