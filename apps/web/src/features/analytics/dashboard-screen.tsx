'use client';

import { Button } from '@open-wallet/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@open-wallet/ui/components/card';
import { Skeleton } from '@open-wallet/ui/components/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@open-wallet/ui/components/toggle-group';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Landmark,
  PiggyBank,
  Plus,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { LoadFailed } from '@/components/load-failed';
import { PageBody } from '@/features/layout/page-body';
import { PageHeader } from '@/features/layout/page-header';
import { QuickAddDialog } from '@/features/transactions/quick-add-dialog';
import { formatCents, formatIsoDate, startOfMonthIso, todayIso } from '@/lib/format';
import { BudgetPulse } from './budget-pulse';
import { CategoryRanking } from './category-ranking';
import { MicroArea, MicroBars } from './micro-chart';
import { MonthlySpendingChart } from './monthly-spending-chart';
import { NetWorthChart } from './net-worth-chart';
import {
  useNetWorth,
  useNetWorthSummary,
  useSpendingByCategory,
  useSpendingMonthly,
} from './queries';
import { RecentTransactions } from './recent-transactions';
import { StatCard, type StatDelta } from './stat-card';
import { ACTIVITY_MONTHS, useMainCheckingAccount } from './use-main-checking-account';

/** No entry predates it: the "since the beginning" bound. */
const EPOCH = '1970-01-01';

const PERIODS = [
  { value: '3m', label: '3 months', months: 3 },
  { value: '6m', label: '6 months', months: 6 },
  { value: '1y', label: '1 year', months: 12 },
  { value: 'all', label: 'All', months: null },
] as const;

type PeriodValue = (typeof PERIODS)[number]['value'];

/** Complete months taken into account in the averages and sketches of the tiles. */
const HISTORY_MONTHS = 6;

const PERCENT_SIGNED = new Intl.NumberFormat('en-GB', {
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});

const PERCENT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/**
 * Goes back `months` months from today.
 *
 * Day overflow (a 31st in a 30-day month) shifts the bound by one day: irrelevant for a
 * window counted in months, and it avoids shipping a date library for three lines.
 */
function monthsAgoIso(months: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth() - months, now.getDate()))
    .toISOString()
    .slice(0, 10);
}

function average(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

/**
 * Drops the months before the household's first entry.
 *
 * `spendingMonthly` systematically fills its twelve buckets, including those preceding
 * the creation of the household. Leaving them in an average means dividing by months in
 * which nothing could happen: a two-month-old household that spent €600 would read
 * "average: €100" and believe it is overspending.
 */
function sinceFirstActivity<T extends { spentCents: number; incomeCents: number }>(rows: T[]): T[] {
  const start = rows.findIndex((row) => row.spentCents !== 0 || row.incomeCents !== 0);
  return start === -1 ? [] : rows.slice(start);
}

/** "Average of the last 6 months", but readable when there is only one. */
function averageHint(cents: number | null, months: number): string | undefined {
  if (cents === null) {
    return undefined;
  }
  return months === 1
    ? `Last month: ${formatCents(cents)}`
    : `Average of the last ${months} months: ${formatCents(cents)}`;
}

function signOf(value: number): StatDelta['direction'] {
  if (value > 0) {
    return 'up';
  }
  return value < 0 ? 'down' : 'flat';
}

/**
 * The dashboard: where the household stands, and whether it needs attention.
 *
 * The screen answers in that order, and its layout follows exactly that order. First
 * the figures — net worth, expenses, income, savings of the month — each with its
 * recent history, because an amount alone never says whether it is normal. Then the
 * trajectory of net worth, the only curve that deserves the full width. Then two
 * readings of the month: what came in and out, and where it went. Finally what calls
 * for action — the latest entries and the envelopes under strain.
 *
 * What is not there is just as deliberate: no flow diagram (it calls for lingering,
 * that is the Analysis screen), and no more system status, moved to the settings — a
 * finance dashboard has no business opening on Redis latency.
 */
export function DashboardScreen() {
  const [adding, setAdding] = useState(false);
  const [period, setPeriod] = useState<PeriodValue>('1y');

  const chosen = PERIODS.find((option) => option.value === period) ?? PERIODS[2];
  const from = chosen.months === null ? EPOCH : monthsAgoIso(chosen.months);

  const summary = useNetWorthSummary();
  const netWorth = useNetWorth({ from });
  const breakdown = useSpendingByCategory();
  const monthly = useSpendingMonthly(12);
  const checking = useMainCheckingAccount(monthsAgoIso(ACTIVITY_MONTHS));

  const netCents = summary.data?.current.netCents ?? 0;
  const previousCents = summary.data?.netCents30dAgo ?? null;
  const deltaCents = previousCents === null ? null : netCents - previousCents;
  const deltaPercent =
    deltaCents !== null && previousCents !== null && previousCents !== 0
      ? (deltaCents / Math.abs(previousCents)) * 100
      : null;

  const netDelta: StatDelta | undefined =
    deltaCents === null
      ? undefined
      : {
          label:
            deltaPercent === null
              ? formatCents(deltaCents, { signed: true })
              : `${PERCENT_SIGNED.format(deltaPercent)}%`,
          tone: deltaCents > 0 ? 'positive' : deltaCents < 0 ? 'negative' : 'neutral',
          direction: signOf(deltaCents),
        };

  const spentCents = summary.data?.spentThisMonthCents ?? 0;
  const incomeCents = summary.data?.incomeThisMonthCents ?? 0;
  const savedCents = incomeCents - spentCents;
  const savingsRate = incomeCents > 0 ? (savedCents / incomeCents) * 100 : null;

  const months = monthly.data ?? [];
  // The last month of the series is the current one: it would skew any average it was
  // mixed into. It stays in the sketches, where it is precisely what one comes to
  // compare.
  const settled = sinceFirstActivity(months).slice(0, -1).slice(-HISTORY_MONTHS);
  const recent = months.slice(-(HISTORY_MONTHS + 1));
  const averageSpent = average(settled.map((row) => row.spentCents));
  const averageIncome = average(settled.map((row) => row.incomeCents));

  const points = netWorth.data ?? [];
  const firstPoint = points[0];
  const windowDeltaCents =
    points.length > 1 ? (points.at(-1)?.netCents ?? 0) - (firstPoint?.netCents ?? 0) : null;

  const monthFrom = startOfMonthIso();
  const monthTo = todayIso();

  return (
    <>
      <PageHeader
        title="Dashboard"
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus data-icon="inline-start" />
            <span className="max-sm:hidden">Quick </span>entry
          </Button>
        }
      />

      {/* `auto-rows-max` is not decorative: `PageBody` has a definite height and the
          dashboard exceeds it. With `auto` rows, the engine starts from each item's
          automatic minimum size then grows while there is room — and that of a `Card`,
          which carries `overflow-hidden`, is zero. The row of the "Net worth" card, the
          only card placed directly here, was therefore starved and clipped to fifty
          pixels while its neighbours, plain `div`s with `overflow: visible`, kept their
          min-content as a floor. `max-content` freezes each row on its content: the
          container overflows, and its `overflow-auto` takes care of it. */}
      <PageBody className="grid auto-rows-max content-start gap-4 sm:gap-6">
        {/* Five tiles, a single reading: heading, figure, change, history. They go to
            two columns from `sm` and to five on a large screen; the checking account
            tile, the fifth, takes the full width in two columns so as not to be
            orphaned. */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {summary.isError ? (
            // The four tiles fall back to `?? 0` when the request fails: without this
            // guard, an outage would show as zero net worth and savings of zero euros,
            // in green.
            <LoadFailed className="sm:col-span-2 xl:col-span-5" />
          ) : summary.isPending ? (
            Array.from({ length: 5 }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton
              <Skeleton key={index} className="h-36 w-full" />
            ))
          ) : (
            <>
              <StatCard
                label="Net worth"
                icon={Wallet}
                value={formatCents(netCents)}
                delta={netDelta}
                hint={
                  deltaCents === null
                    ? 'Not enough history to compare'
                    : `${formatCents(deltaCents, { signed: true })} over 30 days`
                }
                chart={
                  <MicroArea
                    // The last thirty points of the curve already loaded: exactly the
                    // window whose change is announced above, and not one more request.
                    values={points.slice(-30).map((point) => point.netCents)}
                    className={
                      deltaCents !== null && deltaCents < 0 ? 'text-destructive' : 'text-success'
                    }
                  />
                }
              />

              <StatCard
                label="Spent this month"
                icon={ArrowDownRight}
                value={formatCents(spentCents)}
                hint={averageHint(averageSpent, settled.length)}
                chart={
                  <MicroBars
                    values={recent.map((row) => row.spentCents)}
                    className="text-foreground"
                  />
                }
              />

              <StatCard
                label="Received this month"
                icon={ArrowUpRight}
                value={formatCents(incomeCents)}
                hint={averageHint(averageIncome, settled.length)}
                chart={
                  <MicroBars
                    values={recent.map((row) => row.incomeCents)}
                    className="text-foreground"
                  />
                }
              />

              <StatCard
                label="Saved this month"
                icon={PiggyBank}
                value={formatCents(savedCents, { signed: true })}
                valueTone={savedCents >= 0 ? 'positive' : 'negative'}
                delta={
                  savingsRate === null
                    ? undefined
                    : {
                        label: `${PERCENT.format(savingsRate)}%`,
                        tone: savedCents >= 0 ? 'positive' : 'negative',
                        direction: signOf(savedCents),
                      }
                }
                hint={
                  savingsRate === null
                    ? 'No income this month'
                    : 'Share of this month’s income left'
                }
                chart={
                  <MicroBars
                    values={recent.map((row) => row.incomeCents - row.spentCents)}
                    className="text-success"
                  />
                }
              />
              {checking.account && (
                <StatCard
                  className="sm:col-span-2 xl:col-span-1"
                  label="Checking account"
                  icon={Landmark}
                  value={formatCents(checking.account.balanceCents)}
                  valueTone={checking.account.balanceCents < 0 ? 'negative' : undefined}
                  hint={`${checking.account.name} · ${checking.activity} entr${checking.activity === 1 ? 'y' : 'ies'} in ${ACTIVITY_MONTHS} months`}
                />
              )}
            </>
          )}
        </section>

        <Card>
          <CardHeader className="border-b">
            <CardTitle>Net worth</CardTitle>
            <CardDescription>
              {firstPoint && windowDeltaCents !== null
                ? `Since ${formatIsoDate(firstPoint.onDate, 'full')} · ${formatCents(windowDeltaCents, { signed: true })}`
                : 'Assets minus debts, one point per day'}
            </CardDescription>
            <CardAction>
              <ToggleGroup
                variant="outline"
                spacing={0}
                size="sm"
                aria-label="Period of the curve"
                value={[period]}
                onValueChange={(next) => {
                  const [value] = next;
                  if (value) {
                    setPeriod(value as PeriodValue);
                  }
                }}
              >
                {PERIODS.map((option) => (
                  <ToggleGroupItem key={option.value} value={option.value}>
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </CardAction>
          </CardHeader>
          <CardContent>
            {netWorth.isError ? (
              <LoadFailed />
            ) : netWorth.isPending ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <NetWorthChart points={points} />
            )}
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="border-b">
              <CardTitle>Expenses and income</CardTitle>
              <CardDescription>
                Last twelve months. Transfers are left out: they move money without bringing any in
                or out.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {monthly.isError ? (
                <LoadFailed />
              ) : monthly.isPending ? (
                <Skeleton className="h-64 w-full" />
              ) : (
                <MonthlySpendingChart rows={months} />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b">
              <CardTitle>Where the money goes</CardTitle>
              <CardDescription>Spending categories this month</CardDescription>
            </CardHeader>
            <CardContent>
              {breakdown.isError ? (
                <LoadFailed />
              ) : breakdown.isPending ? (
                <Skeleton className="h-56 w-full" />
              ) : (
                <CategoryRanking rows={breakdown.data ?? []} from={monthFrom} to={monthTo} />
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="border-b">
              <CardTitle>Latest transactions</CardTitle>
              <CardAction>
                <Button
                  variant="ghost"
                  size="sm"
                  render={<Link href="/transactions" />}
                  nativeButton={false}
                >
                  See all
                  <ArrowRight data-icon="inline-end" />
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <RecentTransactions />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b">
              <CardTitle>Budgets</CardTitle>
              <CardAction>
                <Button
                  variant="ghost"
                  size="sm"
                  render={<Link href="/budgets" />}
                  nativeButton={false}
                >
                  Details
                  <ArrowRight data-icon="inline-end" />
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <BudgetPulse />
            </CardContent>
          </Card>
        </div>
      </PageBody>

      <QuickAddDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
