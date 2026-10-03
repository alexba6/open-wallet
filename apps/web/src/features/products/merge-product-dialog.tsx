'use client';

import type { Product } from '@open-wallet/contracts';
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
import { Spinner } from '@open-wallet/ui/components/spinner';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatContent } from './format';
import { type ProductChoice, ProductCombobox } from './product-combobox';
import { errorMessage, useMergeProduct, useProduct } from './queries';

/**
 * Merges a duplicate into the product that stays.
 *
 * The operation cannot be undone: the dialog says exactly what is going to happen, and
 * warns when the size differs — the comparable prices of the moved purchases will then
 * be recomputed with the target's size.
 */
export function MergeProductDialog({
  open,
  onOpenChange,
  product,
  onMerged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The duplicate, which will disappear. */
  product: Product | null;
  onMerged?: (target: Product) => void;
}) {
  const merge = useMergeProduct();
  const [choice, setChoice] = useState<ProductChoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setChoice(null);
      setError(null);
    }
  }, [open]);

  const target = useProduct(choice?.productId ?? '');

  const contentDiffers =
    product !== null &&
    target.data !== undefined &&
    (target.data.unit !== product.unit ||
      target.data.referenceQuantity !== product.referenceQuantity);

  const submit = async () => {
    if (!product) {
      return;
    }
    if (!choice?.productId) {
      setError('Choose the product to keep.');
      return;
    }

    try {
      const merged = await merge.mutateAsync({ id: product.id, intoId: choice.productId });
      toast.success(`“${product.canonicalLabel}” merged into “${merged.canonicalLabel}”`);
      onOpenChange(false);
      onMerged?.(merged);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not merge'));
    }
  };

  const purchases = product?.purchaseCount ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Merge “{product?.canonicalLabel}”</DialogTitle>
          <DialogDescription>
            {purchases > 0
              ? `Its ${purchases} purchase${purchases > 1 ? 's' : ''} will move to the chosen product, `
              : 'The chosen product '}
            which keeps its label, unit and size. “{product?.canonicalLabel}” will become another
            name of that product: typed again, it will land on it. A merge cannot be undone.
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
              <FieldLabel htmlFor="merge-target">Product to keep</FieldLabel>
              <ProductCombobox
                id="merge-target"
                value={choice}
                onChange={(next) => {
                  setChoice(next);
                  setError(null);
                }}
                invalid={error !== null}
                allowCreate={false}
                excludeId={product?.id}
              />
              {contentDiffers && target.data && (
                <FieldDescription>
                  Different size: the comparable prices of the moved purchases will be recomputed
                  with “
                  {formatContent(target.data.unit, target.data.referenceQuantity) ?? 'per unit'}
                  ”.
                </FieldDescription>
              )}
            </Field>

            {error && <FieldError>{error}</FieldError>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={merge.isPending}>
                {merge.isPending && <Spinner data-icon="inline-start" />}
                {merge.isPending ? 'Merging…' : 'Merge'}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
