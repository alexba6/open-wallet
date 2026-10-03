'use client';

import type { AccountSubtype, AccountWithBalance } from '@open-wallet/contracts';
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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import { todayIso } from '@/lib/format';

const SUBTYPES: { value: AccountSubtype; label: string }[] = [
  { value: 'CHECKING', label: 'Checking account' },
  { value: 'SAVINGS', label: 'Savings account' },
  { value: 'CASH', label: 'Cash' },
  { value: 'CREDIT_CARD', label: 'Credit card' },
  { value: 'BROKERAGE', label: 'Brokerage account' },
  { value: 'LIFE_INSURANCE', label: 'Life insurance' },
  { value: 'CRYPTO', label: 'Crypto assets' },
  { value: 'REAL_ESTATE', label: 'Real estate' },
  { value: 'LOAN', label: 'Loan' },
  { value: 'OTHER', label: 'Other' },
];

export function AccountDialog({
  open,
  onOpenChange,
  account,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present: the dialog edits this account instead of creating a new one. */
  account?: AccountWithBalance | null;
}) {
  const client = useQueryClient();
  const editing = account ?? null;

  const [name, setName] = useState('');
  const [subtype, setSubtype] = useState<AccountSubtype>('CHECKING');
  const [institution, setInstitution] = useState('');
  const [balance, setBalance] = useState('');
  const [error, setError] = useState<string | null>(null);

  // The edited account changes from one opening of the dialog to the next: fields must
  // be reset every time, not only on mount.
  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setName(editing?.name ?? '');
    setSubtype(editing?.subtype ?? 'CHECKING');
    setInstitution(editing?.institution ?? '');
    setBalance('');
  }, [open, editing]);

  // A loan or a credit card is a debt, not an asset.
  const kind = subtype === 'CREDIT_CARD' || subtype === 'LOAN' ? 'LIABILITY' : 'ASSET';

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ['accounts'] });
    void client.invalidateQueries({ queryKey: ['transactions'] });
  };

  const create = useMutation({
    mutationFn: (input: Parameters<typeof api.accounts.create>[0]) => api.accounts.create(input),
    onSuccess: invalidate,
  });

  const update = useMutation({
    mutationFn: (input: Parameters<typeof api.accounts.update>[0]) => api.accounts.update(input),
    onSuccess: invalidate,
  });

  const submit = async () => {
    setError(null);

    if (!name.trim()) {
      setError('A name is required.');
      return;
    }

    if (editing) {
      try {
        await update.mutateAsync({
          id: editing.id,
          name: name.trim(),
          subtype,
          institution: institution.trim() || null,
        });
        toast.success(`Account “${name.trim()}” updated`);
        onOpenChange(false);
      } catch (cause) {
        setError(
          typeof cause === 'object' && cause !== null && 'message' in cause
            ? String((cause as { message: unknown }).message)
            : 'Could not update',
        );
      }
      return;
    }

    let openingBalanceCents: number | undefined;
    if (balance.trim()) {
      try {
        openingBalanceCents = parseAmountToCents(balance);
      } catch (cause) {
        setError(cause instanceof InvalidAmountError ? cause.message : 'Unreadable balance');
        return;
      }
    }

    try {
      await create.mutateAsync({
        kind,
        name: name.trim(),
        subtype,
        currency: 'EUR',
        excludeFromNetWorth: false,
        institution: institution.trim() || undefined,
        openingBalanceCents,
        openingBalanceDate: openingBalanceCents === undefined ? undefined : todayIso(),
      });

      toast.success(`Account “${name.trim()}” created`);
      onOpenChange(false);
    } catch (cause) {
      setError(
        typeof cause === 'object' && cause !== null && 'message' in cause
          ? String((cause as { message: unknown }).message)
          : 'Could not create',
      );
    }
  };

  const pending = editing ? update.isPending : create.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit account' : 'New account'}</DialogTitle>
          <DialogDescription>
            {editing
              ? 'The type does not change the accounting nature of the account, set when it was created.'
              : 'The opening balance is backed by the “Opening balance” account, never by a fictitious income.'}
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
              <FieldLabel htmlFor="acc-name">Name</FieldLabel>
              <Input
                id="acc-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Checking account"
                aria-invalid={error !== null || undefined}
                autoFocus
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="acc-subtype">Type</FieldLabel>
              <NativeSelect
                className="w-full"
                id="acc-subtype"
                value={subtype}
                onChange={(event) => setSubtype(event.target.value as AccountSubtype)}
              >
                {SUBTYPES.map((item) => (
                  <NativeSelectOption key={item.value} value={item.value}>
                    {item.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {!editing && <FieldDescription>Recorded as {kind}</FieldDescription>}
            </Field>

            <Field>
              <FieldLabel htmlFor="acc-institution">Institution</FieldLabel>
              <Input
                id="acc-institution"
                value={institution}
                onChange={(event) => setInstitution(event.target.value)}
                placeholder="My bank"
              />
            </Field>

            {!editing && (
              <Field>
                <FieldLabel htmlFor="acc-balance">Current balance</FieldLabel>
                <Input
                  id="acc-balance"
                  value={balance}
                  onChange={(event) => setBalance(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  className="tabular-nums"
                />
                <FieldDescription>Optional — 1,234.56</FieldDescription>
              </Field>
            )}

            {error && <FieldError>{error}</FieldError>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Spinner data-icon="inline-start" />}
                {pending ? 'Saving…' : editing ? 'Save' : 'Create account'}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
