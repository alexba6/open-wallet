'use client';

import { type Product, ProductUnit } from '@open-wallet/contracts';
import { parseQuantity, ReceiptItemError } from '@open-wallet/domain';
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
} from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { flattenCategories, useCategoryTree } from '../accounts/queries';
import { quantityToInput, UNIT_LABEL } from './format';
import { errorMessage, useCreateProduct, useUpdateProduct } from './queries';

const CONTENT_HINT: Record<ProductUnit, string> = {
  UNIT: 'Number of pieces per unit sold (6 for a box of six eggs). Empty: one piece.',
  KILOGRAM: 'Weight of one unit sold, in kg. Empty: product sold by weight.',
  GRAM: 'Weight of one unit sold, in grams (500 for a 500 g pack).',
  LITER: 'Volume of one unit sold, in litres (1.5 for a bottle). Empty: sold by the litre.',
  MILLILITER: 'Volume of one unit sold, in mL (330 for a can).',
};

export function ProductDialog({
  open,
  onOpenChange,
  product,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present: the dialog edits this product instead of creating one. */
  product: Product | null;
}) {
  const create = useCreateProduct();
  const update = useUpdateProduct();
  const categories = useCategoryTree();
  const expenseCategories = flattenCategories(categories.data).filter(
    (category) => category.kind === 'EXPENSE',
  );

  const [label, setLabel] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState<ProductUnit>('UNIT');
  const [content, setContent] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setLabel(product?.canonicalLabel ?? '');
    setBrand(product?.brand ?? '');
    setUnit(product?.unit ?? 'UNIT');
    setContent(product?.referenceQuantity ? quantityToInput(product.referenceQuantity) : '');
    setCategoryId(product?.defaultCategoryId ?? '');
  }, [open, product]);

  const pending = create.isPending || update.isPending;

  const submit = async () => {
    setError(null);

    if (!label.trim()) {
      setError('A label is required.');
      return;
    }

    let referenceQuantity: number | null = null;
    if (content.trim()) {
      try {
        referenceQuantity = parseQuantity(content);
      } catch (cause) {
        setError(cause instanceof ReceiptItemError ? cause.message : 'Unreadable size');
        return;
      }
    }

    try {
      if (product) {
        await update.mutateAsync({
          id: product.id,
          canonicalLabel: label.trim(),
          brand: brand.trim() || null,
          unit,
          referenceQuantity,
          defaultCategoryId: categoryId || null,
        });
        toast.success(`Product “${label.trim()}” updated`);
      } else {
        await create.mutateAsync({
          canonicalLabel: label.trim(),
          brand: brand.trim() || undefined,
          unit,
          referenceQuantity: referenceQuantity ?? undefined,
          defaultCategoryId: categoryId || undefined,
        });
        toast.success(`Product “${label.trim()}” created`);
      }
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not save'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{product ? 'Edit product' : 'New product'}</DialogTitle>
          <DialogDescription>
            Unit and size are used for the comparable price (per kg, per litre or per unit):
            correcting them recomputes the whole history of the product.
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
              <FieldLabel htmlFor="product-label">Label</FieldLabel>
              <Input
                id="product-label"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="Orange juice 1.5 L"
                autoFocus
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="product-brand">Brand</FieldLabel>
              <Input
                id="product-brand"
                value={brand}
                onChange={(event) => setBrand(event.target.value)}
                placeholder="Optional"
              />
            </Field>

            <div className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel htmlFor="product-unit">Unit</FieldLabel>
                <NativeSelect
                  id="product-unit"
                  className="w-full"
                  value={unit}
                  onChange={(event) => setUnit(event.target.value as ProductUnit)}
                >
                  {ProductUnit.options.map((option) => (
                    <NativeSelectOption key={option} value={option}>
                      {UNIT_LABEL[option]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

              <Field>
                <FieldLabel htmlFor="product-content">Size</FieldLabel>
                <Input
                  id="product-content"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  inputMode="decimal"
                  placeholder="—"
                  className="tabular-nums"
                />
              </Field>
            </div>
            <FieldDescription className="-mt-4">{CONTENT_HINT[unit]}</FieldDescription>

            <Field>
              <FieldLabel htmlFor="product-category">Default category</FieldLabel>
              <NativeSelect
                id="product-category"
                className="w-full"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <NativeSelectOption value="">None</NativeSelectOption>
                {expenseCategories.map((category) => (
                  <NativeSelectOption key={category.id} value={category.id}>
                    {'—'.repeat(category.depth)} {category.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>

            {error && <FieldError>{error}</FieldError>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Spinner data-icon="inline-start" />}
                {pending ? 'Saving…' : product ? 'Save' : 'Create'}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
