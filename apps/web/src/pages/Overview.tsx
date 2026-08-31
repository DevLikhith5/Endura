import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { RunRecord, RunStatus } from '@endura/shared';
import { listRuns } from '../lib/api';
import { fetchDailyCosts, type DailyCost } from '../lib/costs';
import { fmtUsd, fmtTokens, fmtDuration, fmtTime } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import { Bars, Donut, DonutLegend, Trend } from '../components/charts';
import { Card, CardHeader, EmptyState, PageHeader, Skeleton, StatCard } from '../components/ui';

const ACTIVE_STATUSES: ReadonlyArray<RunStatus> = [
  'running',
  'queued',
  'waiting_approval',
  'paused',
];

const STATUS_COLORS: Record<RunStatus, string> = {
  completed: '#34d399',
  failed: '#fb7185',
  running: '#38bdf8',
  waiting_approval: '#fbbf24',
  queued: '#a1a1aa',
  paused: '#a1a1aa',
  terminated: '#d4d4d8',
};

export function Overview() {
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [daily, setDaily] = useState<DailyCost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshRuns = useCallback(async () => {
    try {
      setRuns(await listRuns());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load runs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshRuns();
    const t = setInterval(() => void refreshRuns(), 5_000);
    return () => clearInterval(t);
  }, [refreshRuns]);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetchDailyCosts()
        .then((d) => {
          if (!cancelled) setDaily(d);
        })
        .catch(() => {
          // spend data is secondary; runs carry the core view
        });
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const totalCost = runs.reduce((a, b) => a + b.total_cost_usd, 0);
  const totalTokens = runs.reduce((a, b) => a + b.total_tokens, 0);
  const completed = runs.filter((r) => r.status === 'completed').length;
  const failed = runs.filter((r) => r.status === 'failed').length;
  const successRate =
    completed + failed > 0 ? Math.round((completed / (completed + failed)) * 100) : null;

  const active = runs.filter((r) => ACTIVE_STATUSES.includes(r.status));
  const recent = runs.slice(0, 6);

  const statusSegments = (Object.keys(STATUS_COLORS) as RunStatus[])
    .map((status) => ({
      label: status.replace('_', ' '),
      value: runs.filter((r) => r.status === status).length,
      color: STATUS_COLORS[status],
    }))
    .filter((s) => s.value > 0);

  const spendBars = daily.map((d) => ({ label: d.day, value: d.cost_usd }));
  const tokenTrend = daily.map((d) => ({ label: d.day, value: d.tokens }));
  const totalRuns = runs.length;

  return (
    <div className="animate-fade-in space-y-6">
      <PageHeader
        title="Overview"
        description="Live snapshot of the agent runtime — activity, spend, and health at a glance."
      />

      {error && <div className="sr-only">{error}</div>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => (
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
            <StatCard
              label="Success rate"
              value={successRate === null ? '—' : `${successRate}%`}
              accent={successRate !== null && successRate >= 95}
            />
          </>
        )}
      </div>

      <Card className="p-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-sm font-medium text-ink">Active now</h2>
          {active.length > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-accent-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              {active.length} active
            </span>
          )}
        </div>
        {loading ? (
          <div className="mt-4 space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : active.length === 0 ? (
          <div className="mt-4">
            <EmptyState title="No active runs" hint="Runs appear here while they execute." />
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-edge">
            {active.map((run) => (
              <li key={run.id}>
                <Link
                  to={`/runs/${run.id}`}
                  className="flex items-center gap-3 py-2.5 transition-colors duration-150 hover:bg-hover"
                >
                  <StatusBadge status={run.status} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                    {run.task || run.id.slice(0, 8)}
                  </span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-ink-3">
                    {fmtDuration(run.started_at, run.finished_at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-sm font-medium text-ink">Daily spend</h2>
            <span className="text-xs tabular-nums text-ink-3">{fmtUsd(totalCost)} total</span>
          </div>
          {loading || daily.length === 0 ? (
            <div className="mt-5">
              {loading ? (
                <div className="flex h-28 items-end gap-1">
                  {Array.from({ length: 14 }).map((_, i) => (
                    <Skeleton key={i} className="h-full flex-1 rounded-t-sm" />
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No spend data yet"
                  hint="Costs appear here once runs complete."
                />
              )}
            </div>
          ) : (
            <div className="mt-5">
              <Bars data={spendBars} format={fmtUsd} />
              <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-ink-3">
                <span>{daily[0]?.day}</span>
                <span>{daily[daily.length - 1]?.day}</span>
              </div>
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-medium text-ink">Run status</h2>
          {loading ? (
            <div className="mt-5 flex justify-center">
              <Skeleton className="h-40 w-40 rounded-full" />
            </div>
          ) : statusSegments.length === 0 ? (
            <div className="mt-4">
              <EmptyState title="No runs yet" />
            </div>
          ) : (
            <div className="mt-4 flex flex-col items-center gap-5">
              <Donut
                segments={statusSegments}
                centerValue={fmtTokens(totalRuns)}
                centerLabel="runs"
              />
              <DonutLegend segments={statusSegments} />
            </div>
          )}
        </Card>
      </div>

      <Card className="p-5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-sm font-medium text-ink">Token usage</h2>
          <span className="text-xs tabular-nums text-ink-3">{fmtTokens(totalTokens)} total</span>
        </div>
        {loading || daily.length === 0 ? (
          <div className="mt-5">
            {loading ? (
              <Skeleton className="h-28 w-full" />
            ) : (
              <EmptyState title="No usage data yet" />
            )}
          </div>
        ) : (
          <div className="mt-5">
            <Trend points={tokenTrend} format={fmtTokens} />
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Recent runs"
          aside={
            <Link
              to="/runs"
              className="text-xs font-medium text-accent-ink transition-colors duration-150 hover:text-emerald-600"
            >
              View all →
            </Link>
          }
        />
        {loading ? (
          <div className="px-4 py-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="my-2.5 h-4" />
            ))}
          </div>
        ) : recent.length === 0 ? (
          <EmptyState title="No runs yet" hint="Start a run from the Runs page." />
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-thead">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-ink-3">
                  Status
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-ink-3">
                  Task
                </th>
                <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-ink-3">
                  Cost
                </th>
                <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-ink-3">
                  Tokens
                </th>
                <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-ink-3">
                  Started
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {recent.map((run) => (
                <tr key={run.id} className="transition-colors duration-150 hover:bg-hover">
                  <td className="px-4 py-3">
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      to={`/runs/${run.id}`}
                      className="block max-w-xs truncate text-sm font-medium text-ink underline-offset-2 hover:text-emerald-600 hover:underline"
                    >
                      {run.task || `${run.id.slice(0, 8)}…`}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-2">
                    {fmtUsd(run.total_cost_usd)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-2">
                    {fmtTokens(run.total_tokens)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-3">
                    {fmtTime(run.started_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
