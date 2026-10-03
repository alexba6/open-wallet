'use client';

import { InvalidAmountError, parseAmountToCents } from '@open-wallet/domain';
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
import { ToggleGroup, ToggleGroupItem } from '@open-wallet/ui/components/toggle-group';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { todayIso } from '@/lib/format';
import { flattenCategories, useCategoryTree, useRealAccounts } from '../accounts/queries';
import { useCreateTransaction, useCreateTransfer } from './queries';

type Mode = 'EXPENSE' | 'INCOME' | 'TRANSFER';

const MODES: { value: Mode; label: string }[] = [
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'INCOME', label: 'Income' },
  { value: 'TRANSFER', label: 'Transfer' },
];

/**
 * Quick entry.
 *
 * The amount comes first and takes the focus: it is the only piece of data the user
 * already has in mind when opening the dialog. Everything else has a reasonable
 * default, and "Save and next" lets one chain one receipt after another without ever
 * touching the mouse.
 */
export function QuickAddDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const accounts = useRealAccounts();
  const categories = useCategoryTree();
  const flat = flattenCategories(categories.data);

  const createTransaction = useCreateTransaction();
  const createTransfer = useCreateTransfer();

  const [mode, setMode] = useState<Mode>('EXPENSE');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [bookedAt, setBookedAt] = useState(todayIso());
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const amountRef = useRef<HTMLInputElement>(null);

  // Defaults as soon as the data arrives: a form already 80% filled in.
  useEffect(() => {
    // A checking account first: that is where most expenses are paid from.
    const list = accounts.data ?? [];
    const first = list.find((account) => account.subtype === 'CHECKING') ?? list[0];
    if (first && !accountId) {
      setAccountId(first.id);
    }
    const second = list.find((account) => account.id !== first?.id);
    if (second && !toAccountId) {
      setToAccountId(second.id);
    }
  }, [accounts.data, accountId, toAccountId]);

  useEffect(() => {
    if (!categoryId && flat.length > 0) {
      const leaf = flat.find((category) => !category.hasChildren && category.kind === 'EXPENSE');
      setCategoryId(leaf?.id ?? flat[0]?.id ?? '');
    }
  }, [flat, categoryId]);

  const pending = createTransaction.isPending || createTransfer.isPending;

  const submit = async (keepOpen: boolean) => {
    setError(null);

    let amountCents: number;
    try {
      amountCents = parseAmountToCents(amount);
    } catch (cause) {
      setError(cause instanceof InvalidAmountError ? cause.message : 'Unreadable amount');
      amountRef.current?.select();
      return;
    }

    if (amountCents <= 0) {
      setError('The amount must be strictly positive.');
      return;
    }

    try {
      if (mode === 'TRANSFER') {
        await createTransfer.mutateAsync({
          fromAccountId: accountId,
          toAccountId,
          amountCents,
          bookedAt,
          description: description || 'Transfer',
          status: 'POSTED',
        });
      } else {
        await createTransaction.mutateAsync({
          kind: mode,
          accountId,
          bookedAt,
          description: description || (mode === 'EXPENSE' ? 'Expense' : 'Income'),
          status: 'POSTED',
          lines: [{ categoryId, amountCents }],
        });
      }

      toast.success(`“${description || 'Transaction'}” saved`);

      // Account, category and date are kept: what changes from one receipt to the next
      // is the amount and the label.
      setAmount('');
      setDescription('');

      if (keepOpen) {
        amountRef.current?.focus();
      } else {
        onOpenChange(false);
      }
    } catch (cause) {
      const message =
        typeof cause === 'object' && cause !== null && 'message' in cause
          ? String((cause as { message: unknown }).message)
          : 'Could not save';
      setError(message);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Quick entry</DialogTitle>
          <DialogDescription>
            Enter to save, Ctrl+Enter to keep going without closing.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void submit(true);
            }
          }}
        >
          <FieldGroup>
            {/* Base UI handles arrow navigation and the roving tabindex here, which the
                three previous <button>s left to the raw keyboard. Clicking the active
                mode would return an empty array: it is ignored, a segmented selector
                always keeps a choice. */}
            <ToggleGroup
              variant="outline"
              spacing={0}
              size="lg"
              className="w-full"
              aria-label="Kind of entry"
              value={[mode]}
              onValueChange={(next) => {
                const [chosen] = next;
                if (chosen) {
                  setMode(chosen as Mode);
                }
              }}
            >
              {MODES.map((item) => (
                <ToggleGroupItem key={item.value} value={item.value} className="flex-1">
                  {item.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            <Field data-invalid={error !== null || undefined}>
              <FieldLabel htmlFor="qa-amount">Amount</FieldLabel>
              <Input
                id="qa-amount"
                ref={amountRef}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                inputMode="decimal"
                placeholder="0.00"
                aria-invalid={error !== null || undefined}
                autoFocus
                className="text-lg tabular-nums"
              />
              <FieldDescription>45.90 — comma or point</FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="qa-description">Description</FieldLabel>
              <Input
                id="qa-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={mode === 'TRANSFER' ? 'Transfer' : 'Weekly groceries'}
              />
            </Field>

            <div className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel htmlFor="qa-account">
                  {mode === 'TRANSFER' ? 'From' : 'Account'}
                </FieldLabel>
                <NativeSelect
                  className="w-full"
                  id="qa-account"
                  value={accountId}
                  onChange={(event) => setAccountId(event.target.value)}
                >
                  {accounts.data?.map((account) => (
                    <NativeSelectOption key={account.id} value={account.id}>
                      {account.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>

              {mode === 'TRANSFER' ? (
                <Field>
                  <FieldLabel htmlFor="qa-to">To</FieldLabel>
                  <NativeSelect
                    className="w-full"
                    id="qa-to"
                    value={toAccountId}
                    onChange={(event) => setToAccountId(event.target.value)}
                  >
                    {accounts.data
                      ?.filter((account) => account.id !== accountId)
                      .map((account) => (
                        <NativeSelectOption key={account.id} value={account.id}>
                          {account.name}
                        </NativeSelectOption>
                      ))}
                  </NativeSelect>
                </Field>
              ) : (
                <Field>
                  <FieldLabel htmlFor="qa-category">Category</FieldLabel>
                  <NativeSelect
                    className="w-full"
                    id="qa-category"
                    value={categoryId}
                    onChange={(event) => setCategoryId(event.target.value)}
                  >
                    {flat
                      .filter((category) =>
                        mode === 'EXPENSE'
                          ? category.kind === 'EXPENSE'
                          : category.kind === 'INCOME',
                      )
                      .map((category) => (
                        <NativeSelectOption key={category.id} value={category.id}>
                          {' '.repeat(category.depth * 3)}
                          {category.name}
                        </NativeSelectOption>
                      ))}
                  </NativeSelect>
                </Field>
              )}
            </div>

            <Field>
              <FieldLabel htmlFor="qa-date">Date</FieldLabel>
              <Input
                id="qa-date"
                type="date"
                value={bookedAt}
                onChange={(event) => setBookedAt(event.target.value)}
              />
            </Field>

            {error && <FieldError>{error}</FieldError>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => submit(true)}
              >
                Save and next
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Spinner data-icon="inline-start" />}
                {pending ? 'Saving…' : 'Save'}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
