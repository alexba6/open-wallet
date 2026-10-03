'use client';

import type { PricePoint } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@open-wallet/ui/components/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@open-wallet/ui/components/empty';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@open-wallet/ui/components/table';
import { ArrowLeft, Merge, Pencil, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { formatCents, formatIsoDate } from '@/lib/format';
import { flattenCategories, useCategoryTree } from '../accounts/queries';
import { PageBody } from '../layout/page-body';
import { PageHeader } from '../layout/page-header';
import { comparisonSuffix, formatContent, formatQuantity } from './format';
import { MergeProductDialog } from './merge-product-dialog';
import { PriceHistoryChart } from './price-history-chart';
import { ProductDialog } from './product-dialog';
import { usePriceHistory, useProduct } from './queries';

/** Purchases listed under the curve; the full history is on the curve itself. */
const RECENT_PURCHASES = 15;

/**
 * Tolerated gap between the till and the accounting date: a credit card or a
 * pending payment posts the expense later.
 */
const BOOKING_DELAY_DAYS = 7;

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The original expense, found by its label around the purchase date. */
function purchaseHref(point: PricePoint): string {
  const params = new URLSearchParams({
    from: point.observedAt,
    to: addDays(point.observedAt, BOOKING_DELAY_DAYS),
  });
  if (point.transactionDescription) {
    params.set('q', point.transactionDescription);
  }
  return `/transactions?${params.toString()}`;
}

/**
 * A product's page: how much it costs, where, and since when.
 *
 * Everything read here comes from the price history, itself derived from expense items:
 * correcting an item or a size shows here.
 */
export function ProductDetailScreen({ productId }: { productId: string }) {
  const router = useRouter();
  const product = useProduct(productId);
  const history = usePriceHistory(productId);
  const categories = useCategoryTree();
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);

  const categoryLabel = useMemo(
    () =>
      new Map(flattenCategories(categories.data).map((category) => [category.id, category.label])),
    [categories.data],
  );

  if (product.isPending) {
    return (
      <div className="flex flex-col gap-4 p-4 sm:p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!product.data) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <EmptyTitle>Product not found</EmptyTitle>
          <EmptyDescription>
            It may have been merged into another product, or deleted.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" render={<Link href="/products" />} nativeButton={false}>
            All products
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  const data = product.data;
  const suffix = comparisonSuffix(data.unit);
  const content = formatContent(data.unit, data.referenceQuantity);
  const points = history.data?.points ?? [];
  const recent = points.slice(-RECENT_PURCHASES).reverse();
  const perUnit = (cents: number | null) =>
    cents === null ? '—' : `${formatCents(cents)}${suffix}`;

  return (
    <>
      <PageHeader
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate">{data.canonicalLabel}</span>
            {data.brand && (
              <span className="truncate font-normal text-base text-muted-foreground">
                {data.brand}
              </span>
            )}
          </span>
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              <Pencil data-icon="inline-start" />
              Edit
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMerging(true)}>
              <Merge data-icon="inline-start" />
              Merge…
            </Button>
          </>
        }
      />

      <PageBody>
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 mb-4 text-muted-foreground"
          render={<Link href="/products" />}
          nativeButton={false}
        >
          <ArrowLeft data-icon="inline-start" />
          All products
        </Button>

        <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Purchases" value={String(data.purchaseCount)} />
          <Stat
            label="Last price"
            value={data.lastPurchase ? formatCents(data.lastPurchase.unitPriceCents) : '—'}
            hint={
              data.lastPurchase
                ? `${
                    data.lastPurchase.normalizedPriceCents !== null
                      ? `${formatCents(data.lastPurchase.normalizedPriceCents)}${suffix} · `
                      : ''
                  }${formatIsoDate(data.lastPurchase.observedAt, 'full')}`
                : undefined
            }
          />
          <Stat label="Size" value={content ?? 'Per unit'} />
          <Stat
            label="Default category"
            value={
              data.defaultCategoryId ? (categoryLabel.get(data.defaultCategoryId) ?? '—') : '—'
            }
          />
        </dl>

        <Card>
          <CardHeader>
            <CardTitle>Price over time</CardTitle>
          </CardHeader>
          <CardContent>
            {history.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : points.length === 0 ? (
              <p className="py-10 text-center text-muted-foreground text-sm">
                No purchases recorded: the product will show up here as soon as an expense item
                mentions it.
              </p>
            ) : (
              <PriceHistoryChart points={points} unit={data.unit} />
            )}
          </CardContent>
        </Card>

        {history.data && history.data.byMerchant.length > 0 && (
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>By store</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Store</TableHead>
                      <TableHead className="text-right">Purchases</TableHead>
                      <TableHead className="text-right">Last price</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Lowest</TableHead>
                      <TableHead className="text-right">Last purchase</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.data.byMerchant.map((row) => (
                      <TableRow
                        key={row.merchantId ?? 'no-store'}
                        className={row.stale ? 'text-muted-foreground' : undefined}
                      >
                        <TableCell className="font-medium">
                          {row.merchantName ?? 'No store'}
                          {row.cheapest && <Badge className="ml-2">Cheapest</Badge>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.purchaseCount}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {perUnit(row.lastNormalizedPriceCents)}
                        </TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">
                          {perUnit(row.minNormalizedPriceCents)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">
                          {formatIsoDate(row.lastObservedAt, 'full')}
                          {row.stale && (
                            <Badge variant="outline" className="ml-2">
                              old
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="mt-3 text-muted-foreground text-xs">
                Stores are compared on their last price. A price older than{' '}
                {history.data.comparableWindowDays} days is still shown but no longer counts in the
                comparison.
              </p>
            </CardContent>
          </Card>
        )}

        {recent.length > 0 && (
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>Latest purchases</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Store</TableHead>
                      <TableHead className="hidden text-right sm:table-cell">Quantity</TableHead>
                      <TableHead className="text-right">Displayed price</TableHead>
                      <TableHead className="text-right">Comparable</TableHead>
                      <TableHead className="w-16">
                        <span className="sr-only">Expense</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recent.map((point) => (
                      <TableRow key={point.id}>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {formatIsoDate(point.observedAt, 'full')}
                        </TableCell>
                        <TableCell>{point.merchantName ?? 'No store'}</TableCell>
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">
                          {formatQuantity(point.quantity)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCents(point.unitPriceCents)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {perUnit(point.normalizedPriceCents)}
                        </TableCell>
                        <TableCell className="text-right">
                          {point.transactionId && (
                            <Button
                              variant="ghost"
                              size="sm"
                              render={<Link href={purchaseHref(point)} />}
                              nativeButton={false}
                            >
                              View
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        )}
      </PageBody>

      <ProductDialog open={editing} onOpenChange={setEditing} product={data} />
      <MergeProductDialog
        open={merging}
        onOpenChange={setMerging}
        product={data}
        // The displayed product has just disappeared: its purchases are followed to
        // where they went.
        onMerged={(target) => router.replace(`/products/${target.id}`)}
      />
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border p-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 truncate font-semibold text-lg tabular-nums">{value}</dd>
      {hint && <dd className="truncate text-muted-foreground text-xs tabular-nums">{hint}</dd>}
    </div>
  );
}
