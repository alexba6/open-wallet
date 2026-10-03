'use client';

import { InvalidAmountError, parseAmountToCents } from '@open-wallet/domain';
import { Badge } from '@open-wallet/ui/components/badge';
import { Button } from '@open-wallet/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@open-wallet/ui/components/card';
import { Field, FieldError, FieldLabel } from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { useState } from 'react';
import { toast } from 'sonner';
import { formatCents, formatIsoDate, todayIso } from '@/lib/format';
import { useAdjustReconciliation, useCreateReconciliation, useReconciliations } from './queries';

const STATUS_LABEL: Record<string, string> = {
  OPEN: 'gap found',
  BALANCED: 'balanced',
  ADJUSTED: 'adjusted',
};

const STATUS_VARIANT: Record<string, 'secondary' | 'destructive'> = {
  OPEN: 'destructive',
  BALANCED: 'secondary',
  ADJUSTED: 'secondary',
};

/**
 * Checks the computed balance against a statement.
 *
 * Without this screen, the displayed net worth is only a claim made by the software.
 * This is what turns it into a fact verified against an external source.
 */
export function ReconciliationPanel({ accountId }: { accountId: string }) {
  const list = useReconciliations(accountId);
  const create = useCreateReconciliation(accountId);
  const adjust = useAdjustReconciliation(accountId);

  const [statementDate, setStatementDate] = useState(todayIso());
  const [balance, setBalance] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);

    let statementBalanceCents: number;
    try {
      statementBalanceCents = parseAmountToCents(balance);
    } catch (cause) {
      setError(cause instanceof InvalidAmountError ? cause.message : 'Unreadable balance');
      return;
    }

    try {
      const result = await create.mutateAsync({ statementDate, statementBalanceCents });
      if (result.status === 'BALANCED') {
        toast.success('The books are right.');
      } else {
        toast.warning(`Gap of ${formatCents(result.differenceCents, { signed: true })}`);
      }
      setBalance('');
    } catch (cause) {
      setError(
        typeof cause === 'object' && cause !== null && 'message' in cause
          ? String((cause as { message: unknown }).message)
          : 'Could not compare',
      );
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Rapprochement</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field className="w-40">
            <FieldLabel htmlFor="rec-date">Statement date</FieldLabel>
            <Input
              id="rec-date"
              type="date"
              value={statementDate}
              onChange={(event) => setStatementDate(event.target.value)}
            />
          </Field>

          <Field className="w-36" data-invalid={error !== null || undefined}>
            <FieldLabel htmlFor="rec-balance">Statement balance</FieldLabel>
            <Input
              id="rec-balance"
              value={balance}
              onChange={(event) => setBalance(event.target.value)}
              inputMode="decimal"
              placeholder="0.00"
              aria-invalid={error !== null || undefined}
              className="tabular-nums"
            />
          </Field>

          <Button type="submit" disabled={create.isPending || !balance.trim()}>
            {create.isPending && <Spinner data-icon="inline-start" />}
            {create.isPending ? 'Comparing…' : 'Compare'}
          </Button>
        </form>

        {error && <FieldError>{error}</FieldError>}

        {list.data && list.data.length > 0 && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {list.data.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="tabular-nums">{formatIsoDate(row.statementDate)}</span>
                  <Badge variant={STATUS_VARIANT[row.status]}>{STATUS_LABEL[row.status]}</Badge>
                </div>
                <div className="flex items-center gap-3">
                  {row.differenceCents !== 0 && (
                    <span className="tabular-nums text-muted-foreground">
                      {formatCents(row.differenceCents, { signed: true })}
                    </span>
                  )}
                  {row.status === 'OPEN' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={adjust.isPending}
                      onClick={() => adjust.mutate(row.id)}
                    >
                      Post the adjustment
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {list.data && list.data.length === 0 && (
          <p className="text-muted-foreground text-sm">No reconciliations for this account.</p>
        )}
      </CardContent>
    </Card>
  );
}
