'use client';

import { Area, AreaChart, ResponsiveContainer } from 'recharts';
import { useAccountBalance } from './queries';

/**
 * Minimal preview of the balance over the last 90 days, without axis or tooltip — just
 * enough to see at a glance, in the list, whether an account is going up or down. The
 * full detail stays on the account's page.
 */
export function BalanceSparkline({ accountId }: { accountId: string }) {
  const balance = useAccountBalance(accountId, {
    from: new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10),
  });

  const points = balance.data ?? [];
  if (points.length < 2) {
    return <div className="h-8 w-24 shrink-0" />;
  }

  const trendingUp = (points.at(-1)?.balanceCents ?? 0) >= (points[0]?.balanceCents ?? 0);

  return (
    <div className="h-8 w-24 shrink-0">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <defs>
            <linearGradient id={`spark-${accountId}`} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="5%"
                stopColor={trendingUp ? 'var(--chart-1)' : 'var(--destructive)'}
                stopOpacity={0.35}
              />
              <stop
                offset="95%"
                stopColor={trendingUp ? 'var(--chart-1)' : 'var(--destructive)'}
                stopOpacity={0.02}
              />
            </linearGradient>
          </defs>
          <Area
            dataKey="balanceCents"
            type="monotone"
            fill={`url(#spark-${accountId})`}
            stroke={trendingUp ? 'var(--chart-1)' : 'var(--destructive)'}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
