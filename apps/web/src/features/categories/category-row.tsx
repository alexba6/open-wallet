'use client';

import type { AccountNode, CategoryTotal } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@open-wallet/ui/components/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@open-wallet/ui/components/dropdown-menu';
import { cn } from '@open-wallet/ui/lib/utils';
import { ArchiveRestore, ChevronRight, MoreHorizontal, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { CategoryDot } from '@/components/category-dot';
import { categoryColorOrMuted } from '@/lib/category-color';
import { formatCents } from '@/lib/format';

const EMPTY_TOTAL: CategoryTotal = {
  categoryId: '',
  ownCents: 0,
  subtreeCents: 0,
  ownCount: 0,
  subtreeCount: 0,
};

export interface CategoryRowActions {
  onEdit: (node: AccountNode) => void;
  onArchive: (node: AccountNode) => void;
  onAddChild: (node: AccountNode) => void;
}

interface CategoryRowProps extends CategoryRowActions {
  node: AccountNode;
  depth: number;
  /** The parent's hue, applied when the category has none — as the API does. */
  inheritedColor: string | null;
  totals: Map<string, CategoryTotal> | undefined;
  /** Denominator of the proportion bars: the total of the section. */
  sectionCents: number;
  /** Link to the transactions, already carrying the displayed period. */
  hrefFor: (id: string) => string;
  openIds: Set<string>;
  onOpenChange: (id: string, open: boolean) => void;
}

export function CategoryRow({
  node,
  depth,
  inheritedColor,
  totals,
  sectionCents,
  hrefFor,
  openIds,
  onOpenChange,
  ...actions
}: CategoryRowProps) {
  const hasChildren = node.children.length > 0;
  const color = node.color ?? inheritedColor;
  const total = totals?.get(node.id) ?? EMPTY_TOTAL;

  // A parent category is worth what its descendants are worth; that is the figure one
  // looks for when reading it collapsed.
  const share = sectionCents > 0 ? Math.abs(total.subtreeCents) / sectionCents : 0;
  const unused = total.subtreeCount === 0;

  return (
    <Collapsible
      render={<li />}
      open={hasChildren && openIds.has(node.id)}
      onOpenChange={(open) => onOpenChange(node.id, open)}
      disabled={!hasChildren}
    >
      <div
        className="group relative flex items-center gap-2 px-3 py-1.5 hover:bg-accent/40"
        style={{ paddingLeft: `${depth * 1.25 + 0.75}rem` }}
      >
        {hasChildren ? (
          <CollapsibleTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Expand or collapse ${node.name}`}
                className="relative size-5 shrink-0 text-muted-foreground"
              />
            }
          >
            {/* The arrow rotates through `data-panel-open`, set by Base UI on the
                trigger: no React state to keep twice. */}
            <ChevronRight className="transition-transform in-data-[panel-open]:rotate-90" />
          </CollapsibleTrigger>
        ) : (
          <span className="size-5 shrink-0" aria-hidden />
        )}

        <CategoryDot color={color} />

        {/* Stretched link: the whole row leads to the transactions, without nesting a
            button in an anchor — the arrow and the menu come back in front. */}
        <Link
          href={hrefFor(node.id)}
          className={cn(
            'min-w-0 flex-1 truncate after:absolute after:inset-0 hover:underline',
            depth === 0 && 'font-medium',
            unused && 'text-muted-foreground',
          )}
        >
          {node.name}
        </Link>

        {node.isSystem && <Badge variant="secondary">system</Badge>}
        {node.isArchived && <Badge variant="outline">archived</Badge>}

        <div
          className="hidden h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-muted sm:block lg:w-24"
          title={`${Math.round(share * 100)}% of the section`}
        >
          <div
            className="h-full rounded-full"
            style={{
              width: `${Math.min(100, share * 100)}%`,
              backgroundColor: categoryColorOrMuted(color),
            }}
          />
        </div>

        <span
          className={cn('w-28 shrink-0 text-right tabular-nums', unused && 'text-muted-foreground')}
        >
          {unused ? '—' : formatCents(total.subtreeCents)}
        </span>

        <span className="hidden w-20 shrink-0 text-right text-muted-foreground text-sm tabular-nums md:block">
          {total.subtreeCount}
        </span>

        {node.isSystem ? (
          <span className="size-7 shrink-0" aria-hidden />
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Actions for ${node.name}`}
                  className="relative size-7 shrink-0"
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => actions.onEdit(node)}>
                  <Pencil />
                  Rename / move
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => actions.onAddChild(node)}>
                  <Plus />
                  Add a subcategory
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => actions.onArchive(node)}>
                  <ArchiveRestore />
                  {node.isArchived ? 'Unarchive' : 'Archive'}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {hasChildren && (
        <CollapsibleContent render={<ul />}>
          {node.children.map((child) => (
            <CategoryRow
              key={child.id}
              node={child}
              depth={depth + 1}
              inheritedColor={color}
              totals={totals}
              sectionCents={sectionCents}
              hrefFor={hrefFor}
              openIds={openIds}
              onOpenChange={onOpenChange}
              {...actions}
            />
          ))}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}
