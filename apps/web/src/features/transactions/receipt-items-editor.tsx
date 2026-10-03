'use client';

import type { ReceiptItem, ReceiptItemInput } from '@open-wallet/contracts';
import {
  InvalidAmountError,
  parseAmountToCents,
  parseQuantity,
  ReceiptItemError,
  receiptLineTotalCents,
} from '@open-wallet/domain';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@open-wallet/ui/components/collapsible';
import { Input } from '@open-wallet/ui/components/input';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { formatCents } from '@/lib/format';
import { centsToInput, quantityToInput } from '../products/format';
import { type ProductChoice, ProductCombobox } from '../products/product-combobox';

export interface ItemRow {
  key: string;
  product: ProductChoice | null;
  quantity: string;
  unitPrice: string;
  discount: string;
}

export function emptyItemRow(): ItemRow {
  return { key: crypto.randomUUID(), product: null, quantity: '1', unitPrice: '', discount: '' };
}

export function toItemRows(items: readonly ReceiptItem[]): ItemRow[] {
  return items.map((item) => ({
    key: item.id,
    product: item.productId
      ? { productId: item.productId, label: item.product?.canonicalLabel ?? item.rawLabel }
      : { productId: null, label: item.rawLabel },
    quantity: quantityToInput(item.quantity),
    unitPrice: centsToInput(item.unitPriceCents),
    discount: item.discountCents > 0 ? centsToInput(item.discountCents) : '',
  }));
}

/** Comparable fingerprint of a list, to know whether it has changed since it was loaded. */
export function itemRowsFingerprint(rows: readonly ItemRow[]): string {
  return JSON.stringify(rows.map(({ key: _key, ...rest }) => rest));
}

/**
 * A row read as values, or the error preventing it. None goes through without a
 * product.
 */
function readRow(row: ItemRow): ReceiptItemInput & { totalCents: number } {
  if (!row.product) {
    throw new ReceiptItemError('Choose a product.');
  }

  const quantity = row.quantity.trim() ? parseQuantity(row.quantity) : 1;
  const unitPriceCents = parseAmountToCents(row.unitPrice || '');
  const discountCents = row.discount.trim() ? parseAmountToCents(row.discount) : 0;
  const totalCents = receiptLineTotalCents({ quantity, unitPriceCents, discountCents });

  return {
    ...(row.product.productId
      ? { productId: row.product.productId }
      : { productLabel: row.product.label }),
    quantity,
    unitPriceCents,
    discountCents,
    totalCents,
  };
}

function safeTotal(row: ItemRow): number | null {
  try {
    return readRow(row).totalCents;
  } catch {
    return null;
  }
}

/** The items ready for the API, or an error naming the faulty row. */
export function parseItemRows(rows: readonly ItemRow[]): ReceiptItemInput[] {
  return rows.map((row, index) => {
    try {
      const { totalCents: _total, ...input } = readRow(row);
      return input;
    } catch (cause) {
      const detail =
        cause instanceof ReceiptItemError || cause instanceof InvalidAmountError
          ? cause.message
          : 'unreadable input';
      throw new ReceiptItemError(`Item ${index + 1}: ${detail}`);
    }
  });
}

/**
 * Details of an expense's items.
 *
 * Purely descriptive: the sum of the items may differ from the amount — a partially
 * recorded receipt remains a valid entry. The gap is displayed, never blocking.
 */
export function ReceiptItemsEditor({
  rows,
  onRowsChange,
  amountCents,
  loading,
  open,
  onOpenChange,
}: {
  rows: ItemRow[];
  onRowsChange: (rows: ItemRow[]) => void;
  /** Current amount of the form, `null` as long as it is unreadable. */
  amountCents: number | null;
  loading: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const totals = rows.map(safeTotal);
  const sum = totals.reduce<number>((acc, total) => acc + (total ?? 0), 0);
  const gap = amountCents === null || rows.length === 0 ? 0 : amountCents - sum;

  const patch = (key: string, change: Partial<ItemRow>) =>
    onRowsChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className="rounded-lg border border-border"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-sm">
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform in-data-[panel-open]:rotate-90"
          aria-hidden
        />
        Articles
        {rows.length > 0 && <Badge variant="secondary">{rows.length}</Badge>}
        {rows.length > 0 && (
          <span className="ml-auto text-muted-foreground tabular-nums">{formatCents(sum)}</span>
        )}
      </CollapsibleTrigger>

      <CollapsibleContent className="flex flex-col gap-3 border-border border-t px-3 py-3">
        {loading ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            {rows.length === 0 && (
              <p className="text-muted-foreground text-sm">
                Detail what the expense contains to track your products and their prices.
              </p>
            )}

            <ul className="flex flex-col gap-3">
              {rows.map((row, index) => {
                const total = totals[index];
                const label = `Item ${index + 1}`;

                return (
                  <li
                    key={row.key}
                    className="flex flex-col gap-2 border-border border-b pb-3 last:border-b-0 last:pb-0"
                  >
                    <div className="flex items-center gap-2">
                      <ProductCombobox
                        value={row.product}
                        onChange={(product) => patch(row.key, { product })}
                        invalid={row.product === null}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove item ${index + 1}`}
                        onClick={() => onRowsChange(rows.filter((other) => other.key !== row.key))}
                      >
                        <Trash2 />
                      </Button>
                    </div>

                    <div className="grid grid-cols-[4rem_1fr_1fr_auto] items-center gap-2">
                      <Input
                        aria-label={`${label} — quantity`}
                        value={row.quantity}
                        onChange={(event) => patch(row.key, { quantity: event.target.value })}
                        inputMode="decimal"
                        placeholder="Qty"
                        className="tabular-nums"
                      />
                      <Input
                        aria-label={`${label} — unit price`}
                        value={row.unitPrice}
                        onChange={(event) => patch(row.key, { unitPrice: event.target.value })}
                        inputMode="decimal"
                        placeholder="Unit price"
                        className="tabular-nums"
                      />
                      <Input
                        aria-label={`${label} — discount`}
                        value={row.discount}
                        onChange={(event) => patch(row.key, { discount: event.target.value })}
                        inputMode="decimal"
                        placeholder="Discount"
                        className="tabular-nums"
                      />
                      <span className="min-w-16 text-right text-sm tabular-nums">
                        {typeof total === 'number' ? formatCents(total) : '—'}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onRowsChange([...rows, emptyItemRow()])}
              >
                <Plus data-icon="inline-start" />
                Add an item
              </Button>

              {gap !== 0 && (
                <p className="text-destructive text-sm tabular-nums" role="status">
                  Gap of {formatCents(Math.abs(gap))} with the amount
                  {gap > 0 ? ' (partial items?)' : ''}
                </p>
              )}
            </div>
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
