'use client';

import type { ReceiptItemInput, TransactionDetail } from '@open-wallet/contracts';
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
import { Field, FieldError, FieldGroup, FieldLabel } from '@open-wallet/ui/components/field';
import { Input } from '@open-wallet/ui/components/input';
import { NativeSelect, NativeSelectOption } from '@open-wallet/ui/components/native-select';
import { Spinner } from '@open-wallet/ui/components/spinner';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatCents } from '@/lib/format';
import { flattenCategories, useCategoryTree, useRealAccounts } from '../accounts/queries';
import { useReceiptItems, useReplaceReceiptItems } from '../products/queries';
import { useUpdateTransaction } from './queries';
import {
  type ItemRow,
  itemRowsFingerprint,
  parseItemRows,
  ReceiptItemsEditor,
  toItemRows,
} from './receipt-items-editor';

function tryParseCents(input: string): number | null {
  try {
    return parseAmountToCents(input);
  } catch {
    return null;
  }
}

const KIND_LABEL: Record<TransactionDetail['kind'], string> = {
  EXPENSE: 'Expense',
  INCOME: 'Income',
  TRANSFER: 'Transfer',
  ADJUSTMENT: 'Reconciliation adjustment',
  OPENING_BALANCE: 'Opening balance',
};

/**
 * Editing an already recorded transaction.
 *
 * The nature (expense / income / transfer) is not changed here — it involves accounts
 * of different natures from the start, and changing it afterwards would amount to
 * creating another one. Only `ADJUSTMENT` and `OPENING_BALANCE` stay read-only: these
 * are transactions the system produces itself (reconciliation, account opening), not
 * free entries.
 *
 * A split (several category lines) is not edited here either, for the same reason quick
 * entry does not offer it on creation: beyond one line, a full entry screen is the
 * right tool.
 */
export function EditTransactionDialog({
  transaction,
  onOpenChange,
}: {
  transaction: TransactionDetail | null;
  onOpenChange: (open: boolean) => void;
}) {
  const accounts = useRealAccounts();
  const categories = useCategoryTree();
  const flat = flattenCategories(categories.data);
  const update = useUpdateTransaction();

  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [bookedAt, setBookedAt] = useState('');
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const isExpense = transaction?.kind === 'EXPENSE';
  const receiptItems = useReceiptItems(transaction?.id ?? null, isExpense);
  const replaceItems = useReplaceReceiptItems();
  const [itemRows, setItemRows] = useState<ItemRow[]>([]);
  const [itemsBaseline, setItemsBaseline] = useState(itemRowsFingerprint([]));
  const [itemsOpen, setItemsOpen] = useState(false);
  const itemsLoadedFor = useRef<string | null>(null);

  const isTransfer = transaction?.kind === 'TRANSFER';
  const readOnly = transaction?.kind === 'ADJUSTMENT' || transaction?.kind === 'OPENING_BALANCE';

  useEffect(() => {
    if (!transaction) {
      return;
    }
    setError(null);
    setAmount((transaction.amountCents / 100).toFixed(2));
    setDescription(transaction.description);
    setBookedAt(transaction.bookedAt);

    if (transaction.kind === 'TRANSFER') {
      const to = transaction.entries.find((entry) => entry.position === 0);
      const from = transaction.entries.find((entry) => entry.position === 1);
      setAccountId(from?.accountId ?? '');
      setToAccountId(to?.accountId ?? '');
    } else {
      const real = transaction.entries.find(
        (entry) => entry.account?.kind === 'ASSET' || entry.account?.kind === 'LIABILITY',
      );
      const category = transaction.entries.find(
        (entry) => entry.account?.kind === 'EXPENSE' || entry.account?.kind === 'INCOME',
      );
      setAccountId(real?.accountId ?? '');
      setCategoryId(category?.accountId ?? '');
    }
  }, [transaction]);

  // Once per opening: a background refresh must not overwrite items being typed.
  useEffect(() => {
    if (!transaction) {
      itemsLoadedFor.current = null;
      setItemRows([]);
      setItemsBaseline(itemRowsFingerprint([]));
      setItemsOpen(false);
      return;
    }
    if (!receiptItems.data || itemsLoadedFor.current === transaction.id) {
      return;
    }
    itemsLoadedFor.current = transaction.id;
    const rows = toItemRows(receiptItems.data);
    setItemRows(rows);
    setItemsBaseline(itemRowsFingerprint(rows));
    setItemsOpen(rows.length > 0);
  }, [transaction, receiptItems.data]);

  const submit = async () => {
    if (!transaction) {
      return;
    }
    setError(null);

    let amountCents: number;
    try {
      amountCents = parseAmountToCents(amount);
    } catch (cause) {
      setError(cause instanceof InvalidAmountError ? cause.message : 'Unreadable amount');
      return;
    }

    if (amountCents <= 0) {
      setError('The amount must be strictly positive.');
      return;
    }

    // Only if the list was loaded then modified: sending an empty list because it was
    // never loaded would erase the existing items.
    let items: ReceiptItemInput[] | null = null;
    if (isExpense && receiptItems.isSuccess && itemRowsFingerprint(itemRows) !== itemsBaseline) {
      try {
        items = parseItemRows(itemRows);
      } catch (cause) {
        setItemsOpen(true);
        setError(cause instanceof Error ? cause.message : 'Unreadable items');
        return;
      }
    }

    try {
      if (isTransfer) {
        await update.mutateAsync({
          id: transaction.id,
          description,
          bookedAt,
          amountCents,
          fromAccountId: accountId,
          toAccountId,
        });
      } else {
        await update.mutateAsync({
          id: transaction.id,
          description,
          bookedAt,
          accountId,
          lines: [{ categoryId, amountCents }],
        });
      }

      if (items) {
        await replaceItems.mutateAsync({ id: transaction.id, items });
        setItemsBaseline(itemRowsFingerprint(itemRows));
      }

      toast.success('Transaction updated');
      onOpenChange(false);
    } catch (cause) {
      setError(
        typeof cause === 'object' && cause !== null && 'message' in cause
          ? String((cause as { message: unknown }).message)
          : 'Could not update',
      );
    }
  };

  return (
    <Dialog open={transaction !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{transaction ? KIND_LABEL[transaction.kind] : 'Transaction'}</DialogTitle>
          <DialogDescription>
            {readOnly
              ? 'This transaction was generated by the system: it cannot be edited by hand.'
              : 'A transaction split across several categories cannot be edited here.'}
          </DialogDescription>
        </DialogHeader>

        {readOnly ? (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Description</dt>
              <dd>{transaction?.description}</dd>
              <dt className="text-muted-foreground">Amount</dt>
              <dd className="tabular-nums">
                {transaction && formatCents(transaction.amountCents)}
              </dd>
              <dt className="text-muted-foreground">Date</dt>
              <dd className="tabular-nums">{transaction?.bookedAt}</dd>
            </dl>
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <FieldGroup>
              <Field data-invalid={error !== null || undefined}>
                <FieldLabel htmlFor="et-amount">Amount</FieldLabel>
                <Input
                  id="et-amount"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-invalid={error !== null || undefined}
                  autoFocus
                  className="text-lg tabular-nums"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="et-description">Description</FieldLabel>
                <Input
                  id="et-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </Field>

              <div className="grid grid-cols-2 gap-4">
                <Field>
                  <FieldLabel htmlFor="et-account">{isTransfer ? 'From' : 'Account'}</FieldLabel>
                  <NativeSelect
                    className="w-full"
                    id="et-account"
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

                {isTransfer ? (
                  <Field>
                    <FieldLabel htmlFor="et-to">To</FieldLabel>
                    <NativeSelect
                      className="w-full"
                      id="et-to"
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
                    <FieldLabel htmlFor="et-category">Category</FieldLabel>
                    <NativeSelect
                      className="w-full"
                      id="et-category"
                      value={categoryId}
                      onChange={(event) => setCategoryId(event.target.value)}
                    >
                      {flat
                        .filter((category) => category.kind === transaction?.kind)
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
                <FieldLabel htmlFor="et-date">Date</FieldLabel>
                <Input
                  id="et-date"
                  type="date"
                  value={bookedAt}
                  onChange={(event) => setBookedAt(event.target.value)}
                />
              </Field>

              {isExpense &&
                (receiptItems.isError ? (
                  <FieldError>Items unavailable for now.</FieldError>
                ) : (
                  <ReceiptItemsEditor
                    rows={itemRows}
                    onRowsChange={setItemRows}
                    amountCents={tryParseCents(amount)}
                    loading={receiptItems.isPending}
                    open={itemsOpen}
                    onOpenChange={setItemsOpen}
                  />
                ))}

              {error && <FieldError>{error}</FieldError>}

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={update.isPending || replaceItems.isPending}>
                  {(update.isPending || replaceItems.isPending) && (
                    <Spinner data-icon="inline-start" />
                  )}
                  {update.isPending || replaceItems.isPending ? 'Saving…' : 'Save'}
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
