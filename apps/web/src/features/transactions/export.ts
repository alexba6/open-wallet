import type { TransactionDetail, TransactionFilters } from '@open-wallet/contracts';
import { api } from '@/lib/api-client';
import { describeTransaction } from './describe';

/**
 * Fetches everything matching the filters, cursor page after cursor page — never an
 * offset, never a duplicate if a transaction is recorded during the export. A high
 * limit reduces the number of round trips without changing the result.
 */
export async function fetchAllTransactions(
  filters: Omit<TransactionFilters, 'cursor' | 'limit'>,
): Promise<TransactionDetail[]> {
  const all: TransactionDetail[] = [];
  let cursor: string | undefined;

  for (let guard = 0; guard < 1000; guard++) {
    const page = await api.transactions.list({ ...filters, cursor, limit: 200 });
    all.push(...page.items);
    if (!page.nextCursor) {
      break;
    }
    cursor = page.nextCursor;
  }

  return all;
}

const CSV_HEADER = ['Date', 'Description', 'Type', 'Category', 'Account', 'Amount (€)', 'Status'];

function csvCell(value: string): string {
  // A quote, a comma or a line break calls for quoting: otherwise the value spills into
  // the next column when opened.
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

const KIND_LABEL: Record<TransactionDetail['kind'], string> = {
  EXPENSE: 'Expense',
  INCOME: 'Income',
  TRANSFER: 'Transfer',
  ADJUSTMENT: 'Adjustment',
  OPENING_BALANCE: 'Opening balance',
};

export function toCsv(transactions: TransactionDetail[]): string {
  const rows = transactions.map((transaction) => {
    const summary = describeTransaction(transaction);
    return [
      transaction.bookedAt,
      transaction.description,
      KIND_LABEL[transaction.kind],
      summary.categories.map((category) => category.name).join(' / ') || '—',
      summary.accounts.join(' → ') || '—',
      (summary.signedCents / 100).toFixed(2),
      transaction.status,
    ].map(csvCell);
  });

  // U+FEFF: Excel does not assume UTF-8 without it, and would garble accented
  // characters.
  return `﻿${[CSV_HEADER, ...rows].map((row) => row.join(',')).join('\n')}`;
}

export function toJson(transactions: TransactionDetail[]): string {
  return JSON.stringify(transactions, null, 2);
}

export function downloadFile(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
