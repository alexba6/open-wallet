'use client';

import type { Budget, BudgetPeriod } from '@open-wallet/contracts';
import { InvalidAmountError, parseAmountToCents } from '@open-wallet/domain';
import { Button } from '@open-wallet/ui/components/button';
import { Checkbox } from '@open-wallet/ui/components/checkbox';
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
  FieldLegend,
  FieldSet,
} from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { flattenCategories, useCategoryTree } from '@/features/accounts/queries';
import { todayIso } from '@/lib/format';
import { useCreateBudget, useUpdateBudget } from './queries';

const PERIODS: { value: BudgetPeriod; label: string }[] = [
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'QUARTERLY', label: 'Quarterly' },
  { value: 'YEARLY', label: 'Yearly' },
];

interface LineDraft {
  accountId: string;
  amount: string;
  rollover: boolean;
}

export function BudgetDialog({
  open,
  onOpenChange,
  budget,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present: the dialog edits this budget instead of creating one. */
  budget?: Budget | null;
}) {
  const editing = budget ?? null;
  const rolloverId = useId();
  const categories = useCategoryTree();
  const flat = flattenCategories(categories.data);

  const [name, setName] = useState('');
  const [period, setPeriod] = useState<BudgetPeriod>('MONTHLY');
  const [startsOn, setStartsOn] = useState(todayIso());
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [error, setError] = useState<string | null>(null);

  const create = useCreateBudget();
  const update = useUpdateBudget();
  const pending = editing ? update.isPending : create.isPending;

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setName(editing?.name ?? '');
    setPeriod(editing?.period ?? 'MONTHLY');
    setStartsOn(editing?.startsOn ?? todayIso());
    setLines(
      editing
        ? editing.lines.map((line) => ({
            accountId: line.accountId,
            amount: (line.amountCents / 100).toFixed(2),
            rollover: line.rollover,
          }))
        : [{ accountId: flat[0]?.id ?? '', amount: '', rollover: false }],
    );
  }, [open, editing, flat[0]?.id]);

  const addLine = () =>
    setLines((rows) => [...rows, { accountId: flat[0]?.id ?? '', amount: '', rollover: false }]);
  const removeLine = (index: number) => setLines((rows) => rows.filter((_, i) => i !== index));
  const updateLine = (index: number, patch: Partial<LineDraft>) =>
    setLines((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const submit = async () => {
    setError(null);

    if (!name.trim()) {
      setError('A name is required.');
      return;
    }
    if (lines.length === 0) {
      setError('At least one line is required.');
      return;
    }

    const parsedLines: { accountId: string; amountCents: number; rollover: boolean }[] = [];
    for (const line of lines) {
      if (!line.accountId) {
        setError('Each line must target a category.');
        return;
      }
      try {
        const amountCents = parseAmountToCents(line.amount);
        if (amountCents <= 0) {
          setError('Each amount must be strictly positive.');
          return;
        }
        parsedLines.push({ accountId: line.accountId, amountCents, rollover: line.rollover });
      } catch (cause) {
        setError(cause instanceof InvalidAmountError ? cause.message : 'Unreadable amount');
        return;
      }
    }

    try {
      if (editing) {
        await update.mutateAsync({ id: editing.id, name: name.trim(), lines: parsedLines });
        toast.success(`Budget “${name.trim()}” updated`);
      } else {
        await create.mutateAsync({ name: name.trim(), period, startsOn, lines: parsedLines });
        toast.success(`Budget “${name.trim()}” created`);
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
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit budget' : 'New budget'}</DialogTitle>
          <DialogDescription>
            One line per category — its whole subtree counts in the total.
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
              <FieldLabel htmlFor="bg-name">Name</FieldLabel>
              <Input
                id="bg-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Monthly budget"
                aria-invalid={error !== null || undefined}
                autoFocus
              />
            </Field>

            <div className="grid grid-cols-2 gap-4">
              <Field data-disabled={Boolean(editing) || undefined}>
                <FieldLabel htmlFor="bg-period">Frequency</FieldLabel>
                <NativeSelect
                  className="w-full"
                  id="bg-period"
                  value={period}
                  disabled={Boolean(editing)}
                  onChange={(event) => setPeriod(event.target.value as BudgetPeriod)}
                >
                  {PERIODS.map((item) => (
                    <NativeSelectOption key={item.value} value={item.value}>
                      {item.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

              <Field data-disabled={Boolean(editing) || undefined}>
                <FieldLabel htmlFor="bg-starts">Start</FieldLabel>
                <Input
                  id="bg-starts"
                  type="date"
                  value={startsOn}
                  disabled={Boolean(editing)}
                  onChange={(event) => setStartsOn(event.target.value)}
                />
                {editing && <FieldDescription>Set on creation</FieldDescription>}
              </Field>
            </div>

            <FieldSet>
              <FieldLegend variant="label">Categories</FieldLegend>
              <FieldDescription>
                One line per category — tick “rollover” to carry the unspent remainder over to the
                next period.
              </FieldDescription>

              <FieldGroup className="gap-2">
                {lines.map((line, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: list edited by adding/removing, no stable identifier before saving
                  <Field key={index} orientation="horizontal">
                    <NativeSelect
                      className="flex-1"
                      value={line.accountId}
                      onChange={(event) => updateLine(index, { accountId: event.target.value })}
                      aria-label="Category"
                    >
                      {flat.map((category) => (
                        <NativeSelectOption key={category.id} value={category.id}>
                          {' '.repeat(category.depth * 2)}
                          {category.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>

                    <Input
                      value={line.amount}
                      onChange={(event) => updateLine(index, { amount: event.target.value })}
                      inputMode="decimal"
                      placeholder="0.00"
                      className="w-28 tabular-nums"
                      aria-label="Allocated amount"
                    />

                    <FieldLabel
                      htmlFor={`${rolloverId}-${index}`}
                      className="font-normal text-muted-foreground text-xs"
                    >
                      <Checkbox
                        id={`${rolloverId}-${index}`}
                        checked={line.rollover}
                        onCheckedChange={(checked) =>
                          updateLine(index, { rollover: checked === true })
                        }
                      />
                      report
                    </FieldLabel>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove this line"
                      onClick={() => removeLine(index)}
                      disabled={lines.length === 1}
                    >
                      <Trash2 />
                    </Button>
                  </Field>
                ))}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addLine}
                  className="self-start"
                >
                  <Plus data-icon="inline-start" />
                  Add a category
                </Button>
              </FieldGroup>
            </FieldSet>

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
