import type { RunStatus, StepStatus } from '@endura/shared';
import { cn } from './ui';

/**
 * One status-visualization language for the whole app: a solid, saturated
 * chip with a darker dot. Neutrals are graduated so queued (bright, about
 * to start), paused (dimmed, on hold) and terminated (muted, dead) read
 * differently at a glance.
 */

const RUN_TONES: Record<RunStatus, string> = {
  queued: 'bg-zinc-600 text-zinc-950',
  running: 'bg-sky-500 text-zinc-950',
  waiting_approval: 'bg-amber-500 text-zinc-950',
  paused: 'bg-zinc-500 text-zinc-950',
  completed: 'bg-emerald-500 text-zinc-950',
  failed: 'bg-rose-500 text-zinc-950',
  terminated: 'bg-zinc-800 text-zinc-300',
};

const STEP_TONES: Record<StepStatus, string> = {
  pending: 'bg-zinc-600 text-zinc-950',
  running: 'bg-sky-500 text-zinc-950',
  succeeded: 'bg-emerald-500 text-zinc-950',
  failed: 'bg-rose-500 text-zinc-950',
  retried: 'bg-amber-500 text-zinc-950',
};

function StatusPill({
  label,
  tone,
  className,
}: {
  label: string;
  tone: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium',
        tone,
        className
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-90" aria-hidden="true" />
      {label}
    </span>
  );
}

export function StatusBadge({ status, className }: { status: RunStatus; className?: string }) {
  return (
    <StatusPill
      label={status.replace('_', ' ')}
      tone={RUN_TONES[status]}
      {...(className ? { className } : {})}
    />
  );
}

export function StepStatusBadge({ status, className }: { status: StepStatus; className?: string }) {
  return (
    <StatusPill label={status} tone={STEP_TONES[status]} {...(className ? { className } : {})} />
  );
}
