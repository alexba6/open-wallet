'use client';

import { Button } from '@open-wallet/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@open-wallet/ui/components/dropdown-menu';
import { ToggleGroup, ToggleGroupItem } from '@open-wallet/ui/components/toggle-group';
import { Download, LayoutList, Plus, Table } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { todayIso } from '@/lib/format';
import { PageHeader } from '../layout/page-header';
import { downloadFile, fetchAllTransactions, toCsv, toJson } from './export';
import { FiltersBar } from './filters-bar';
import { QuickAddDialog } from './quick-add-dialog';
import { SavedViews } from './saved-views';
import { TransactionsList } from './transactions-list';
import { type TransactionView, useTransactionFilters, useTransactionView } from './use-filters';

const VIEWS = [
  { value: 'table', label: 'Table view', icon: Table },
  { value: 'cards', label: 'Statement view', icon: LayoutList },
] as const;

export function TransactionsScreen() {
  const filters = useTransactionFilters();
  const { view, setView } = useTransactionView();
  const [quickAdd, setQuickAdd] = useState(false);
  const [exporting, setExporting] = useState(false);

  // "N" opens quick entry from anywhere on the screen.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.matches('input, textarea, select, [contenteditable]');

      if (event.key.toLowerCase() === 'n' && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setQuickAdd(true);
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const exportAs = async (format: 'csv' | 'json') => {
    setExporting(true);
    try {
      // The active filters, cursor and limit aside: export "what is displayed", not
      // necessarily the household's whole history.
      const { limit, ...rest } = filters.query;
      const all = await fetchAllTransactions(rest);

      if (all.length === 0) {
        toast.warning('Nothing to export with these filters.');
        return;
      }

      const filename = `transactions-${todayIso()}.${format}`;
      if (format === 'csv') {
        downloadFile(toCsv(all), filename, 'text/csv;charset=utf-8');
      } else {
        downloadFile(toJson(all), filename, 'application/json');
      }
      toast.success(`${all.length} transaction${all.length > 1 ? 's' : ''} exported`);
    } catch {
      toast.error('Export failed');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Transactions"
        // A single action level with the title: the one people come here to do. The
        // export covers the filtered rows, its place is with the list's controls, not
        // with the name of the screen.
        actions={
          <Button onClick={() => setQuickAdd(true)}>
            <Plus data-icon="inline-start" />
            Add
            {/* The shortcut reminder makes no sense without a keyboard, and it was what
                made the button overflow on a phone. */}
            <kbd
              className="ml-1 rounded border border-primary-foreground/30 px-1 font-mono text-[10px]
                leading-4 max-sm:hidden"
            >
              N
            </kbd>
          </Button>
        }
      />

      <FiltersBar filters={filters} />

      <div className="flex items-center gap-2 border-border border-b px-4 py-2 sm:px-6">
        <SavedViews filters={filters} />

        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="outline" size="sm" disabled={exporting} />}
            className="ml-auto shrink-0"
          >
            <Download data-icon="inline-start" />
            {exporting ? 'Export…' : 'Export'}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => exportAs('csv')}>
                CSV (Excel, Sheets)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => exportAs('json')}>JSON (full)</DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <ToggleGroup
          className="shrink-0"
          variant="outline"
          spacing={0}
          size="sm"
          aria-label="View"
          value={[view]}
          onValueChange={(next) => {
            const [chosen] = next;
            if (chosen) {
              setView(chosen as TransactionView);
            }
          }}
        >
          {VIEWS.map((option) => {
            const Icon = option.icon;

            return (
              <ToggleGroupItem key={option.value} value={option.value} aria-label={option.label}>
                <Icon />
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      </div>

      <TransactionsList filters={filters} view={view} />

      <QuickAddDialog open={quickAdd} onOpenChange={setQuickAdd} />
    </>
  );
}
