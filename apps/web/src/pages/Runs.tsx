import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { RunRecord, RunStatus } from '@endura/shared';
import { listRuns, createRun } from '../lib/api';
import { START_RUN_EVENT } from '../lib/startRun';
import { fmtUsd, fmtTokens, fmtDuration, fmtTime } from '../lib/format';
import { StatusBadge } from '../components/StatusBadge';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  EmptyState,
  INPUT_CLASS,
  PageHeader,
  Segmented,
  TableSkeleton,
  Tag,
} from '../components/ui';

const FILTERS: ReadonlyArray<RunStatus | 'all'> = [
  'all',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'queued',
  'paused',
  'terminated',
];

export function Runs() {
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [filter, setFilter] = useState<RunStatus | 'all'>('all');
  const [task, setTask] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setRuns(await listRuns(filter === 'all' ? undefined : filter));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load runs');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(t);
  }, [refresh]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task.trim() || creating) return;
    setCreating(true);
    try {
      await createRun(task.trim());
      setTask('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start run');
    } finally {
      setCreating(false);
    }
  };

  useEffect(() => {
    const onStart = () => document.getElementById('task')?.focus();
    window.addEventListener(START_RUN_EVENT, onStart);
    return () => window.removeEventListener(START_RUN_EVENT, onStart);
  }, []);

  const emptyTitle = filter === 'all' ? 'No runs yet' : `No ${filter.replace('_', ' ')} runs`;
  const emptyHint =
    filter === 'all'
      ? 'Start one above and it will appear here.'
      : 'Try a different status filter.';

  return (
    <div className="animate-fade-in space-y-6">
      <PageHeader
        title="Runs"
        description="Multi-step agent executions with checkpointed state, retries, and optional human approvals."
      />

      <Card className="p-5">
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <label htmlFor="task" className="text-sm font-medium text-ink">
            Start a run
          </label>
          <div className="flex gap-3">
            <input
              id="task"
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="Describe a multi-step task for the agent…"
              autoComplete="off"
              className={INPUT_CLASS + ' min-w-0 flex-1'}
            />
            <Button type="submit" loading={creating} disabled={!task.trim()}>
              {creating ? 'Starting…' : 'Start run'}
            </Button>
          </div>
          <p className="text-xs text-ink-3">
            Runs a tool-calling loop with checkpointed steps, automatic retries, and an optional
            approval gate.
          </p>
        </form>
      </Card>

      <div className="flex items-center justify-between gap-4">
        <Segmented value={filter} options={FILTERS} onChange={setFilter} ariaLabel="Filter runs" />
        {!loading && (
          <span className="hidden shrink-0 text-xs tabular-nums text-ink-3 sm:inline">
            {runs.length} run{runs.length === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {error && <Alert>{error}</Alert>}

      <Card className="overflow-hidden">
        <CardHeader title="All runs" />
        <table className="w-full text-sm" aria-busy={loading}>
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
                Duration
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-ink-3">
                Started
              </th>
            </tr>
          </thead>
          {loading && runs.length === 0 && <TableSkeleton rows={6} cols={6} />}
          {!loading && runs.length === 0 && (
            <tbody>
              <tr>
                <td colSpan={6} className="px-0 py-0">
                  <EmptyState title={emptyTitle} hint={emptyHint} />
                </td>
              </tr>
            </tbody>
          )}
          {runs.length > 0 && (
            <tbody className="divide-y divide-edge">
              {runs.map((run) => (
                <tr key={run.id} className="transition-colors duration-150 hover:bg-hover">
                  <td className="px-4 py-3">
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      to={`/runs/${run.id}`}
                      className="block max-w-xs truncate text-sm font-medium text-ink underline-offset-2 hover:text-emerald-400 hover:underline"
                    >
                      {run.task || `${run.id.slice(0, 8)}…`}
                    </Link>
                    {run.final_answer && (
                      <p
                        className="mt-1 max-w-xs truncate text-xs text-ink-3"
                        title={run.final_answer}
                      >
                        {run.final_answer}
                      </p>
                    )}
                    {run.parent_run_id && <Tag className="mt-1">sub-agent</Tag>}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-2">
                    {fmtUsd(run.total_cost_usd)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-2">
                    {fmtTokens(run.total_tokens)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-3">
                    {fmtDuration(run.started_at, run.finished_at)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-3">
                    {fmtTime(run.started_at)}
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
