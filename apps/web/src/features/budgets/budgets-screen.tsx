'use client';

import type { Budget } from '@open-wallet/contracts';
import { Button } from '@open-wallet/ui/components/button';
import { Checkbox } from '@open-wallet/ui/components/checkbox';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@open-wallet/ui/components/empty';
import { Field, FieldLabel } from '@open-wallet/ui/components/field';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PiggyBank, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import { PageBody } from '../layout/page-body';
import { PageHeader } from '../layout/page-header';
import { BudgetCard } from './budget-card';
import { BudgetDialog } from './budget-dialog';
import { useBudgets, useDeleteBudget } from './queries';

export function BudgetsScreen() {
  const [showInactive, setShowInactive] = useState(false);
  const budgets = useBudgets(showInactive);
  const client = useQueryClient();
  const remove = useDeleteBudget();

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Budget | null>(null);

  const toggleActive = useMutation({
    mutationFn: (input: { id: string; isActive: boolean }) =>
      api.budgets.update({ id: input.id, isActive: input.isActive }),
    onSuccess: (_, variables) => {
      void client.invalidateQueries({ queryKey: ['budgets'] });
      toast.success(variables.isActive ? 'Budget resumed' : 'Budget paused');
    },
  });

  const onDelete = (budget: Budget) => {
    remove.mutate(budget.id, {
      onSuccess: () => toast.success(`“${budget.name}” deleted`),
      onError: () => toast.error('Could not delete'),
    });
  };

  return (
    <>
      <PageHeader
        title="Budgets"
        actions={
          <div className="flex flex-wrap items-center justify-end gap-3">
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id="bg-show-inactive"
                checked={showInactive}
                onCheckedChange={(checked) => setShowInactive(checked === true)}
              />
              <FieldLabel htmlFor="bg-show-inactive" className="font-normal text-muted-foreground">
                Paused budgets
              </FieldLabel>
            </Field>
            <Button onClick={() => setCreating(true)}>
              <Plus data-icon="inline-start" />
              New budget
            </Button>
          </div>
        }
      />

      <PageBody>
        {budgets.isPending && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        )}

        {budgets.data?.length === 0 && (
          <Empty className="border border-border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PiggyBank />
              </EmptyMedia>
              <EmptyTitle>No budgets</EmptyTitle>
              <EmptyDescription>
                A budget tracks one or more spending categories over a period.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setCreating(true)}>
                <Plus data-icon="inline-start" />
                Create a budget
              </Button>
            </EmptyContent>
          </Empty>
        )}

        {budgets.data && budgets.data.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {budgets.data.map((budget) => (
              <BudgetCard
                key={budget.id}
                budget={budget}
                onEdit={() => setEditing(budget)}
                onArchive={() => toggleActive.mutate({ id: budget.id, isActive: !budget.isActive })}
                onDelete={() => onDelete(budget)}
              />
            ))}
          </div>
        )}
      </PageBody>

      <BudgetDialog open={creating} onOpenChange={setCreating} />
      <BudgetDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        budget={editing}
      />
    </>
  );
}
