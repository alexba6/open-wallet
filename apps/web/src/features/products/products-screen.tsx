'use client';

import type { Product } from '@open-wallet/contracts';
import { Button } from '@open-wallet/ui/components/button';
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@open-wallet/ui/components/input-group';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@open-wallet/ui/components/table';
import { MoreHorizontal, Plus, Search, ShoppingBasket } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { formatCents, formatIsoDate } from '@/lib/format';
import { flattenCategories, useCategoryTree } from '../accounts/queries';
import { PageBody } from '../layout/page-body';
import { PageHeader } from '../layout/page-header';
import { comparisonSuffix, formatContent } from './format';
import { MergeProductDialog } from './merge-product-dialog';
import { ProductDialog } from './product-dialog';
import { errorMessage, useProducts, useRemoveProduct } from './queries';

/**
 * The catalogue, to correct it: label, size, default category.
 *
 * Products mostly come from recording items; this screen is for tidying up — a
 * forgotten size skews the comparable price.
 */
export function ProductsScreen() {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const [merging, setMerging] = useState<Product | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const products = useProducts({ search: debounced, limit: 500 });
  const categories = useCategoryTree();
  const remove = useRemoveProduct();

  const categoryLabel = useMemo(
    () =>
      new Map(flattenCategories(categories.data).map((category) => [category.id, category.label])),
    [categories.data],
  );

  const rows = products.data ?? [];
  const searching = debounced.trim() !== '';

  const onRemove = async (product: Product) => {
    try {
      await remove.mutateAsync(product.id);
      toast.success(`Product “${product.canonicalLabel}” deleted`);
    } catch (cause) {
      toast.error(errorMessage(cause, 'Suppression impossible'));
    }
  };

  return (
    <>
      <PageHeader
        title="Products"
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" />
            New product
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-border border-b px-4 py-3 sm:px-6">
        <InputGroup className="min-w-56 flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search for a product…"
            aria-label="Search for a product"
          />
        </InputGroup>
      </div>

      <PageBody>
        {products.isPending ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 8 }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : rows.length === 0 && !searching ? (
          <Empty className="border border-border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShoppingBasket />
              </EmptyMedia>
              <EmptyTitle>No products</EmptyTitle>
              <EmptyDescription>
                They are created by detailing the items of an expense, from its page — or here.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setCreating(true)}>
                <Plus data-icon="inline-start" />
                Create a product
              </Button>
            </EmptyContent>
          </Empty>
        ) : rows.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Search />
              </EmptyMedia>
              <EmptyTitle>No matching product</EmptyTitle>
              <EmptyDescription>Try another label.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="hidden sm:table-cell">Size</TableHead>
                  <TableHead className="hidden md:table-cell">Default category</TableHead>
                  <TableHead className="text-right">Purchases</TableHead>
                  <TableHead className="text-right">Last price</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell className="max-w-64">
                      <Link
                        href={`/products/${product.id}`}
                        className="block max-w-full truncate font-medium hover:underline"
                      >
                        {product.canonicalLabel}
                      </Link>
                      {product.brand && (
                        <span className="block truncate text-muted-foreground text-xs">
                          {product.brand}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {formatContent(product.unit, product.referenceQuantity) ?? '—'}
                    </TableCell>
                    <TableCell className="hidden max-w-56 truncate text-muted-foreground md:table-cell">
                      {product.defaultCategoryId
                        ? (categoryLabel.get(product.defaultCategoryId) ?? '—')
                        : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {product.purchaseCount}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {product.lastPurchase ? (
                        <>
                          <span className="block">
                            {formatCents(product.lastPurchase.unitPriceCents)}
                          </span>
                          <span className="block text-muted-foreground text-xs">
                            {product.lastPurchase.normalizedPriceCents !== null &&
                              `${formatCents(product.lastPurchase.normalizedPriceCents)}${comparisonSuffix(product.unit)} · `}
                            {formatIsoDate(product.lastPurchase.observedAt)}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Actions for ${product.canonicalLabel}`}
                            />
                          }
                        >
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setEditing(product)}>
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setMerging(product)}>
                            Merge into…
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => void onRemove(product)}
                          >
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </PageBody>

      <ProductDialog
        open={creating || editing !== null}
        onOpenChange={(next) => {
          if (!next) {
            setCreating(false);
            setEditing(null);
          }
        }}
        product={editing}
      />

      <MergeProductDialog
        open={merging !== null}
        onOpenChange={(next) => {
          if (!next) {
            setMerging(null);
          }
        }}
        product={merging}
      />
    </>
  );
}
