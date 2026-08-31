import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import type { StepRecord, RunRecord, RunStatus, LiveEvent, StepStatus } from '@endura/shared';
import { getRunDetail, resolveApproval } from '../lib/api';
import { useLive } from '../lib/useLive';
import { fmtUsd, fmtTokens, fmtDuration, fmtTime } from '../lib/format';
import { StatusBadge, StepStatusBadge } from '../components/StatusBadge';
import { Json } from '../components/Json';
import { Markdown } from '../components/Markdown';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  cn,
  EmptyState,
  INPUT_CLASS,
  Skeleton,
  Tag,
} from '../components/ui';

const STEP_STATUS_STYLES: Record<StepStatus, string> = {
  pending: 'bg-zinc-500',
  running: 'bg-sky-400',
  succeeded: 'bg-emerald-400',
  failed: 'bg-rose-400',
  retried: 'bg-amber-400',
};

function StepRow({ step, isLast }: { step: StepRecord; isLast: boolean }) {
  const [open, setOpen] = useState(false);
  const showInput = step.input !== null && step.input !== undefined;
  const showOutput = step.output !== null && step.output !== undefined;
  const expandable = showInput || showOutput;

  return (
    <li className="relative">
      <span aria-hidden="true" className="absolute left-4 top-0 h-1/2 w-px bg-edge" />
      {!isLast && (
        <span aria-hidden="true" className="absolute left-4 top-1/2 h-1/2 w-px bg-edge" />
      )}
      <span
        aria-hidden="true"
        className={cn(
          'absolute left-4 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full',
          STEP_STATUS_STYLES[step.status]
        )}
      />
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        disabled={!expandable}
        className={cn(
          'flex w-full items-center gap-3 py-3 pl-10 pr-4 text-left transition-colors duration-150',
          expandable ? 'hover:bg-hover' : 'cursor-default'
        )}
      >
        <span className="w-8 shrink-0 font-mono text-xs tabular-nums text-ink-3">
          #{step.step_index}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
          {step.step_type}
        </span>
        {step.attempt > 1 && <Tag className="shrink-0">retry ×{step.attempt}</Tag>}
        {step.cost_usd != null && step.cost_usd > 0 && (
          <span className="shrink-0 font-mono text-xs tabular-nums text-ink-3">
            {fmtUsd(step.cost_usd)}
          </span>
        )}
        <span className="hidden shrink-0 font-mono text-xs tabular-nums text-ink-3 sm:inline">
          {fmtDuration(step.started_at, step.finished_at)}
        </span>
        <StepStatusBadge status={step.status} className="shrink-0" />
        {expandable && (
          <svg
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className={cn(
              'h-4 w-4 shrink-0 text-ink-3 transition-transform duration-150',
              open && 'rotate-180'
            )}
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>
      {open && expandable && (
        <div className="grid gap-4 pb-4 pl-10 pr-4 sm:grid-cols-2">
          {showInput && (
            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-ink-3">
                Input
              </div>
              <div className="max-h-72 overflow-auto rounded-lg border border-edge bg-surface-2 p-3">
                <Json value={step.input} />
              </div>
            </div>
          )}
          {showOutput && (
            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-ink-3">
                Output
              </div>
              <div className="max-h-72 overflow-auto rounded-lg border border-edge bg-surface-2 p-3">
                <Json value={step.output} />
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function DetailSkeleton() {
  return (
    <div className="animate-pulse space-y-6" aria-hidden="true">
      <Card className="space-y-4 p-4">
        <div className="flex items-center gap-3">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-5 w-44" />
        </div>
        <div className="grid grid-cols-2 gap-4 border-t border-edge pt-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-14" />
              <Skeleton className="h-5 w-24" />
            </div>
          ))}
        </div>
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Step trace" />
        <div className="px-4 py-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 py-3">
              <Skeleton className="h-2.5 w-2.5 rounded-full" />
              <Skeleton className="h-3 w-8" />
              <Skeleton className="h-3 w-32" />
              <Skeleton className="ml-auto h-3 w-12" />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function SubagentRow({ run }: { run: RunRecord }) {
  const [open, setOpen] = useState(false);
  const hasAnswer = run.final_answer && run.final_answer.trim().length > 0;

  return (
    <li>
      <button
        type="button"
        onClick={() => hasAnswer && setOpen((v) => !v)}
        className={cn(
          'flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-150',
          hasAnswer ? 'hover:bg-hover' : 'cursor-default'
        )}
      >
        <StatusBadge status={run.status} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
          {run.task || `${run.id.slice(0, 8)}…`}
        </span>
        {run.total_cost_usd > 0 && (
          <span className="shrink-0 font-mono text-xs tabular-nums text-ink-3">
            {fmtUsd(run.total_cost_usd)}
          </span>
        )}
        <span className="hidden shrink-0 font-mono text-xs tabular-nums text-ink-3 sm:inline">
          {fmtDuration(run.started_at, run.finished_at)}
        </span>
        <Link
          to={`/runs/${run.id}`}
          onClick={(e) => e.stopPropagation()}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink"
        >
          View
        </Link>
        {hasAnswer && (
          <svg
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className={cn(
              'h-4 w-4 shrink-0 text-ink-3 transition-transform duration-150',
              open && 'rotate-180'
            )}
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>
      {open && hasAnswer && (
        <div className="border-t border-edge bg-surface-2 px-4 py-3 pl-14">
          <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-ink-3">
            Answer
          </div>
          <div className="max-h-60 overflow-auto rounded-lg border border-edge bg-surface p-3">
            <Markdown content={run.final_answer!} />
          </div>
        </div>
      )}
    </li>
  );
}

export function RunDetail() {
  const { id } = useParams<{ id: string }>();
  const [run, setRun] = useState<RunRecord | null>(null);
  const [steps, setSteps] = useState<StepRecord[]>([]);
  const [subagents, setSubagents] = useState<RunRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState<'approving' | 'rejecting' | null>(null);
  const [approvalToken, setApprovalToken] = useState(
    () => sessionStorage.getItem('endura.approvalToken') ?? ''
  );
  const liveEvent = useRef<boolean>(false);

  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      const detail = await getRunDetail(id);
      setRun(detail.run);
      setSteps(detail.steps);
      setSubagents(detail.subagents ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load run');
    }
  }, [id]);

  const onLive = useCallback(
    (ev: LiveEvent) => {
      liveEvent.current = true;
      if (ev.kind === 'run') {
        const status = (ev.payload as { status?: RunStatus } | undefined)?.status;
        if (status) setRun((prev) => (prev ? { ...prev, status } : prev));
      }
      void refresh();
    },
    [refresh]
  );

  const connState = useLive(id ?? '', onLive);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (connState === 'open') return;
    const t = setInterval(() => void refresh(), 4_000);
    return () => clearInterval(t);
  }, [connState, refresh]);

  useEffect(() => {
    sessionStorage.setItem('endura.approvalToken', approvalToken);
  }, [approvalToken]);

  const act = async (resolution: 'approved' | 'rejected') => {
    if (!id) return;
    setActing(resolution === 'approved' ? 'approving' : 'rejecting');
    try {
      await resolveApproval(id, resolution);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Approval failed');
    } finally {
      setActing(null);
    }
  };

  if (!run) {
    return (
      <div className="animate-fade-in space-y-6">
        <Skeleton className="h-4 w-48" />
        <DetailSkeleton />
      </div>
    );
  }

  const waiting = run.status === 'waiting_approval';
  const isLive = run.status === 'running' || run.status === 'queued' || run.status === 'paused';
  const liveLabel =
    connState === 'open' ? 'Live' : connState === 'connecting' ? 'Connecting…' : 'Reconnecting…';

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex items-center gap-2 text-sm">
        <Link to="/" className="text-ink-3 transition-colors duration-150 hover:text-ink">
          Runs
        </Link>
        <span className="text-edge-strong" aria-hidden="true">
          /
        </span>
        <span className="max-w-[220px] truncate font-mono text-xs text-ink-2">{id}</span>
      </div>

      {error && <Alert>{error}</Alert>}

      <Card className="p-5">
        {run.task && (
          <h1 className="mb-4 text-lg font-semibold tracking-tight text-ink">{run.task}</h1>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <StatusBadge status={run.status} />
            <span className="truncate font-mono text-xs text-ink-2">{run.id}</span>
            {run.parent_run_id && <Tag>sub-agent</Tag>}
          </div>
          {isLive && (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-panel px-2.5 ring-1 ring-inset ring-edge">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  connState === 'open' ? 'bg-emerald-400' : 'bg-ink-3'
                )}
                aria-hidden="true"
              />
              <span className="text-xs font-medium text-ink-2">{liveLabel}</span>
            </span>
          )}
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-edge pt-5 sm:grid-cols-4">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-ink-3">Cost</dt>
            <dd className="mt-1 font-mono text-base tabular-nums text-ink">
              {fmtUsd(run.total_cost_usd)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-ink-3">Tokens</dt>
            <dd className="mt-1 font-mono text-base tabular-nums text-ink">
              {fmtTokens(run.total_tokens)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-ink-3">Duration</dt>
            <dd className="mt-1 font-mono text-base tabular-nums text-ink">
              {fmtDuration(run.started_at, run.finished_at)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-ink-3">Started</dt>
            <dd className="mt-1 font-mono text-base tabular-nums text-ink">
              {fmtTime(run.started_at)}
            </dd>
          </div>
        </dl>
      </Card>

      {run.status === 'completed' && run.final_answer && (
        <Card className="border-emerald-500/25 p-5">
          <h2 className="text-sm font-medium text-accent-ink">Result</h2>
          <div className="mt-2">
            <Markdown content={run.final_answer} />
          </div>
        </Card>
      )}

      {waiting && (
        <Card className="border-amber-500/25 bg-amber-500/[0.06] p-5">
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-medium text-warn-ink">Approval required</h2>
          </div>
          <p className="mt-1.5 text-xs text-warn-ink/70">
            This run paused to ask for human approval before continuing.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label htmlFor="approval-token" className="sr-only">
              Approval token
            </label>
            <input
              id="approval-token"
              type="password"
              value={approvalToken}
              onChange={(e) => setApprovalToken(e.target.value)}
              placeholder="Approval token"
              autoComplete="off"
              className={INPUT_CLASS + ' w-64 max-w-full'}
            />
            <Button
              onClick={() => void act('approved')}
              loading={acting === 'approving'}
              disabled={acting !== null}
            >
              Approve
            </Button>
            <Button
              variant="danger"
              onClick={() => void act('rejected')}
              loading={acting === 'rejecting'}
              disabled={acting !== null}
            >
              Reject
            </Button>
          </div>
        </Card>
      )}

      {subagents.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader
            title="Subagents"
            aside={
              <span className="text-xs tabular-nums text-ink-3">
                {subagents.length} sub-agent{subagents.length === 1 ? '' : 's'}
              </span>
            }
          />
          <ul className="divide-y divide-edge">
            {subagents.map((sa) => (
              <SubagentRow key={sa.id} run={sa} />
            ))}
          </ul>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader
          title="Step trace"
          aside={
            <span className="text-xs tabular-nums text-ink-3">
              {steps.length} step{steps.length === 1 ? '' : 's'}
            </span>
          }
        />
        {steps.length === 0 ? (
          <EmptyState
            title="No steps recorded yet"
            hint="Steps appear here as the run progresses."
          />
        ) : (
          <ul>
            {steps.map((s, i) => (
              <StepRow key={`${s.step_index}-${s.id}`} step={s} isLast={i === steps.length - 1} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
