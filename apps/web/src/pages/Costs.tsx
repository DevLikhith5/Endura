import { useEffect, useState } from 'react';
import { fetchDailyCosts, type DailyCost } from '../lib/costs';
import { fmtUsd, fmtTokens, fmtDay } from '../lib/format';
import { Bars } from '../components/charts';
import {
  Alert,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Skeleton,
  StatCard,
  TableSkeleton,
} from '../components/ui';

export function Costs() {
  const [daily, setDaily] = useState<DailyCost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchDailyCosts()
      .then((d) => {
        if (!cancelled) setDaily(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load costs');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const totalCost = daily.reduce((a, b) => a + b.cost_usd, 0);
  const totalTokens = daily.reduce((a, b) => a + b.tokens, 0);
  const totalRuns = daily.reduce((a, b) => a + b.runs, 0);
  const first = daily[0];
  const last = daily[daily.length - 1];
  const range = first && last ? `${fmtDay(last.day)} – ${fmtDay(first.day)}` : null;
  const spendBars = daily.map((d) => ({ label: d.day, value: d.cost_usd }));

  return (
    <div className="animate-fade-in space-y-6">
      <PageHeader title="Costs" description="Aggregated token usage and spend across all runs." />

      <div className="grid gap-4 sm:grid-cols-3">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} className="space-y-3 p-4">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-6 w-28" />
            </Card>
          ))
        ) : (
          <>
            <StatCard label="Total cost" value={fmtUsd(totalCost)} accent={totalCost > 0} />
            <StatCard label="Total tokens" value={fmtTokens(totalTokens)} />
            <StatCard label="Runs executed" value={fmtTokens(totalRuns)} />
          </>
        )}
      </div>

      {error && <Alert>{error}</Alert>}

      <Card className="p-5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-sm font-medium text-ink">Daily spend</h2>
          {range && <span className="text-xs tabular-nums text-ink-3">{range}</span>}
        </div>
        {!loading && daily.length === 0 ? (
          <EmptyState title="No spend data yet" hint="Costs appear here once runs complete." />
        ) : loading ? (
          <div className="mt-5 flex h-32 items-end gap-1">
            {Array.from({ length: 14 }).map((_, i) => (
              <Skeleton key={i} className="h-full flex-1 rounded-t-sm" />
            ))}
          </div>
        ) : (
          <div className="mt-5">
            <Bars data={spendBars} format={fmtUsd} />
            <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-ink-3">
              <span>{last?.day}</span>
              <span>{first?.day}</span>
            </div>
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Daily breakdown"
          aside={
            !loading && (
              <span className="text-xs tabular-nums text-ink-3">
                {daily.length} day{daily.length === 1 ? '' : 's'}
              </span>
            )
          }
        />
        <table className="w-full text-sm" aria-busy={loading}>
          <thead className="bg-thead">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-ink-3">
                Day
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-ink-3">
                Runs
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-ink-3">
                Tokens
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-ink-3">
                Cost
              </th>
            </tr>
          </thead>
          {loading && <TableSkeleton rows={6} cols={4} />}
          {!loading && daily.length === 0 && (
            <tbody>
              <tr>
                <td colSpan={4} className="px-0 py-0">
                  <EmptyState
                    title="No cost data yet"
                    hint="Daily totals appear here once runs complete."
                  />
                </td>
              </tr>
            </tbody>
          )}
          {daily.length > 0 && (
            <tbody className="divide-y divide-edge">
              {daily.map((row) => (
                <tr key={row.day} className="transition-colors duration-150 hover:bg-hover">
                  <td className="px-4 py-3 font-mono text-xs text-ink-2" title={row.day}>
                    {fmtDay(row.day)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-2">
                    {fmtTokens(row.runs)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-2">
                    {fmtTokens(row.tokens)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink">
                    {fmtUsd(row.cost_usd)}
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </Card>
    </div>
  );
}
