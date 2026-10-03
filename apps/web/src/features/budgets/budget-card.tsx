'use client';

import type { Budget } from '@open-wallet/contracts';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@open-wallet/ui/components/dropdown-menu';
import { Progress } from '@open-wallet/ui/components/progress';
import { cn } from '@open-wallet/ui/lib/utils';
import { ArchiveRestore, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { CategoryDot } from '@/components/category-dot';
import { formatCents } from '@/lib/format';
import { BUDGET_STATUS_LABEL, budgetIndicatorClass } from './status';

const PERIOD_LABEL: Record<Budget['period'], string> = {
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  YEARLY: 'yearly',
};

export function BudgetCard({
  budget,
  onEdit,
  onArchive,
  onDelete,
}: {
  budget: Budget;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{budget.name}</CardTitle>
        <CardDescription className="text-xs">
          {PERIOD_LABEL[budget.period]} · {budget.currentPeriodFrom} → {budget.currentPeriodTo}
          {!budget.isActive && ' · paused'}
        </CardDescription>

        <CardAction>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon" aria-label={`Actions for ${budget.name}`} />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={onEdit}>
                  <Pencil />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onArchive}>
                  <ArchiveRestore />
                  {budget.isActive ? 'Pause' : 'Resume'}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onDelete} variant="destructive">
                  <Trash2 />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {budget.lines.map((line) => (
          <div key={line.id}>
            <div className="mb-1 flex items-center justify-between text-sm">
              <span className="flex min-w-0 items-center gap-1.5">
                <CategoryDot color={line.accountColor} />
                <span className="truncate">{line.accountName}</span>
                {line.rollover && (
                  <RotateCcw
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-label="Rollover enabled"
                  />
                )}
              </span>
              <span className="tabular-nums">
                {formatCents(line.spentCents)} / {formatCents(line.amountCents)}
              </span>
            </div>

            <Progress
              value={Math.min(100, Math.round(line.percentUsed))}
              className={cn('gap-1', budgetIndicatorClass(line.status))}
            />

            <div className="mt-1 flex items-center justify-between text-muted-foreground text-xs">
              <Badge
                variant={
                  line.status === 'over'
                    ? 'destructive'
                    : line.status === 'warning'
                      ? 'outline'
                      : 'secondary'
                }
              >
                {BUDGET_STATUS_LABEL[line.status]}
              </Badge>
              <span>Projection: {formatCents(line.projectedCents)}</span>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
