'use client';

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
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { errorMessage, useCreateHousehold } from './queries';

const CURRENCIES = ['EUR', 'CHF', 'GBP', 'USD', 'CAD'] as const;

/**
 * Offered time zones.
 *
 * The full list comes from the browser when it can give it: hard-coding a few capitals
 * would condemn all the others. The fallback covers a few likely cases.
 */
function timezones(): string[] {
  const fallback = [
    'Europe/Paris',
    'Europe/Brussels',
    'Europe/Zurich',
    'Europe/Luxembourg',
    'America/Montreal',
  ];

  try {
    const all = Intl.supportedValuesOf('timeZone');
    return all.length > 0 ? [...all] : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Creating a household.
 *
 * Time zone and currency are asked for here because the whole ledger that follows
 * assumes them. The rest — name included — can be changed later from the settings.
 */
export function CreateHouseholdDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('Europe/Paris');
  const [currency, setCurrency] = useState<string>('EUR');
  const [error, setError] = useState<string | null>(null);
  const create = useCreateHousehold();

  useEffect(() => {
    if (open) {
      setName('');
      setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris');
      setCurrency('EUR');
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    setError(null);

    if (name.trim().length < 2) {
      setError('The name must be at least two characters long.');
      return;
    }

    try {
      await create.mutateAsync({ name: name.trim(), timezone, currency });
      toast.success(`Household “${name.trim()}” created — you are in it.`);
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not create'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New household</DialogTitle>
          <DialogDescription>
            You become its owner, with a ready-to-use chart of accounts. The session switches to it
            right away.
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
              <FieldLabel htmlFor="household-name">Name</FieldLabel>
              <Input
                id="household-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Smith household"
                aria-invalid={error !== null || undefined}
                autoFocus
              />
              <FieldDescription>Can be changed later.</FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="household-timezone">Time zone</FieldLabel>
              <NativeSelect
                className="w-full"
                id="household-timezone"
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
              >
                {timezones().map((zone) => (
                  <NativeSelectOption key={zone} value={zone}>
                    {zone}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>

            <Field>
              <FieldLabel htmlFor="household-currency">Currency</FieldLabel>
              <NativeSelect
                className="w-full"
                id="household-currency"
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              >
                {CURRENCIES.map((code) => (
                  <NativeSelectOption key={code} value={code}>
                    {code}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>Permanent: every amount will assume it.</FieldDescription>
            </Field>

            {error && <FieldError>{error}</FieldError>}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending && <Spinner data-icon="inline-start" />}
                {create.isPending ? 'Creating…' : 'Create household'}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
