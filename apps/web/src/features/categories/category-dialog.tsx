'use client';

import {
  type AccountKind,
  type AccountNode,
  CATEGORY_COLORS,
  type CategoryColor,
} from '@open-wallet/contracts';
import { Button } from '@open-wallet/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@open-wallet/ui/components/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { ToggleGroup, ToggleGroupItem } from '@open-wallet/ui/components/toggle-group';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import { categoryColorVar } from '@/lib/category-color';
import { flattenCategories, useCategoryTree } from '../accounts/queries';

/**
 * The hue read from the database, brought back to the palette.
 *
 * The contract outputs `color` as a free string to tolerate old rows; the form only
 * writes values from the palette.
 */
function asCategoryColor(value: string | null | undefined): CategoryColor | null {
  return value && (CATEGORY_COLORS as readonly string[]).includes(value)
    ? (value as CategoryColor)
    : null;
}

/** A category and its whole subtree: it cannot be moved under itself. */
function collectIds(node: AccountNode): string[] {
  return [node.id, ...node.children.flatMap(collectIds)];
}

export function CategoryDialog({
  open,
  onOpenChange,
  category,
  initialKind,
  initialParent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present: the dialog edits this category instead of creating one. */
  category?: AccountNode | null;
  /** Section (Expenses/Income) from which "New category" was opened. */
  initialKind?: AccountKind;
  /** Created from "Add a subcategory": the parent is already chosen. */
  initialParent?: AccountNode | null;
}) {
  const client = useQueryClient();
  const editing = category ?? null;
  const kind: AccountKind = editing?.kind ?? initialParent?.kind ?? initialKind ?? 'EXPENSE';

  const tree = useCategoryTree(true);
  const excluded = editing ? new Set(collectIds(editing)) : new Set<string>();
  const parentOptions = flattenCategories(tree.data).filter(
    (option) => option.kind === kind && !excluded.has(option.id),
  );

  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [color, setColor] = useState<CategoryColor | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setName(editing?.name ?? '');
    setParentId(editing?.parentId ?? initialParent?.id ?? '');
    setColor(asCategoryColor(editing?.color));
  }, [open, editing, initialParent]);

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ['categories'] });
    void client.invalidateQueries({ queryKey: ['transactions'] });
  };

  const create = useMutation({
    mutationFn: (input: Parameters<typeof api.accounts.create>[0]) => api.accounts.create(input),
    onSuccess: invalidate,
  });

  const update = useMutation({
    mutationFn: (input: Parameters<typeof api.accounts.update>[0]) => api.accounts.update(input),
    onSuccess: invalidate,
  });

  const pending = editing ? update.isPending : create.isPending;

  const submit = async () => {
    setError(null);

    if (!name.trim()) {
      setError('A name is required.');
      return;
    }

    try {
      if (editing) {
        await update.mutateAsync({
          id: editing.id,
          name: name.trim(),
          parentId: parentId || null,
          color,
        });
        toast.success(`Category “${name.trim()}” updated`);
      } else {
        await create.mutateAsync({
          kind,
          name: name.trim(),
          parentId: parentId || undefined,
          // Left empty, the API takes the parent's hue.
          color: color ?? undefined,
          currency: 'EUR',
          excludeFromNetWorth: false,
        });
        toast.success(`Category “${name.trim()}” created`);
      }
      onOpenChange(false);
    } catch (cause) {
      setError(
        typeof cause === 'object' && cause !== null && 'message' in cause
          ? String((cause as { message: unknown }).message)
          : 'Could not save',
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editing
              ? 'Edit category'
              : kind === 'EXPENSE'
                ? 'New expense category'
                : 'New income category'}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? 'Moving a category rewrites its path and that of its children.'
              : kind === 'EXPENSE'
                ? 'A spending category. Its nature is set on creation and never changes.'
                : 'A source of income. Its nature is set on creation and never changes.'}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <FieldGroup>
            <Field data-invalid={error !== null || undefined}>
              <FieldLabel htmlFor="cat-name">Name</FieldLabel>
              <Input
                id="cat-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Subscriptions"
                aria-invalid={error !== null || undefined}
                autoFocus
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="cat-parent">Parent category</FieldLabel>
              <NativeSelect
                className="w-full"
                id="cat-parent"
                value={parentId}
                onChange={(event) => setParentId(event.target.value)}
              >
                <NativeSelectOption value="">None (top level)</NativeSelectOption>
                {parentOptions.map((option) => (
                  <NativeSelectOption key={option.id} value={option.id}>
                    {'—'.repeat(option.depth)} {option.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>Optional — leave empty for a top-level category</FieldDescription>
            </Field>

            <Field>
              <FieldTitle id="cat-color-label">Colour</FieldTitle>
              <ToggleGroup
                aria-labelledby="cat-color-label"
                spacing={1}
                className="flex-wrap"
                value={color ? [color] : []}
                onValueChange={(next) => setColor(asCategoryColor(next[0]))}
              >
                {CATEGORY_COLORS.map((swatch) => (
                  <ToggleGroupItem
                    key={swatch}
                    value={swatch}
                    size="sm"
                    className="w-7 px-0"
                    aria-label={swatch}
                  >
                    <span
                      aria-hidden
                      className="size-3.5 rounded-full"
                      style={{ backgroundColor: categoryColorVar(swatch) }}
                    />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <FieldDescription>
                Used in the flow diagram, the charts and the dots. Left empty on a subcategory, the
                parent’s colour applies.
              </FieldDescription>
            </Field>

            {error && <FieldError>{error}</FieldError>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Spinner data-icon="inline-start" />}
                {pending ? 'Saving…' : editing ? 'Save' : 'Create'}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
