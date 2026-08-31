import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Mark } from './Mark';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cn('h-4 w-4 shrink-0 animate-spin', className)}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  loading?: boolean;
}

const BUTTON_VARIANTS: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary:
    'bg-emerald-500 text-zinc-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] hover:bg-emerald-400',
  secondary: 'border border-edge-strong text-ink hover:border-zinc-500 hover:bg-hover',
  danger: 'border border-rose-500/40 text-danger-ink hover:bg-rose-500/10',
  ghost: 'text-ink-2 hover:bg-hover hover:text-ink',
};

export function Button({
  variant = 'primary',
  loading = false,
  disabled,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium',
        'transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        className
      )}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export const INPUT_CLASS =
  'h-10 rounded-lg border border-edge-strong bg-surface-2 px-3.5 text-sm text-ink transition-colors duration-150 placeholder:text-ink-3 hover:border-zinc-500 focus:border-emerald-500/60';

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('rounded-lg border border-edge bg-surface', className)}>{children}</div>
  );
}

export function CardHeader({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-edge px-4 py-3">
      <h2 className="text-sm font-medium text-ink">{title}</h2>
      {aside}
    </div>
  );
}

export function PageHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="space-y-1.5">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      {description && <p className="text-sm text-ink-2">{description}</p>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex w-full items-center gap-1 overflow-x-auto rounded-lg border border-edge bg-panel p-1 sm:w-auto"
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          aria-pressed={value === option}
          className={cn(
            'inline-flex h-7 shrink-0 items-center rounded-md px-3 text-xs font-medium uppercase tracking-wide transition-colors duration-150',
            value === option ? 'bg-pill text-pill-ink' : 'text-ink-2 hover:bg-hover hover:text-ink'
          )}
        >
          {option.replace('_', ' ')}
        </button>
      ))}
    </div>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="animate-fade-in rounded-lg border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm text-danger-ink"
    >
      {children}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded bg-skeleton', className)} />;
}

const SKELETON_WIDTHS = ['w-16', 'w-28', 'w-14', 'w-20', 'w-24', 'w-16'];

export function TableSkeleton({ rows = 6, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <tbody className="animate-pulse" aria-hidden="true">
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} className="border-t border-edge">
          {Array.from({ length: cols }).map((_, c) => (
            <td key={c} className="px-4 py-4">
              <Skeleton className={cn('h-3', SKELETON_WIDTHS[c % SKELETON_WIDTHS.length])} />
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
      <span className="grid h-10 w-10 place-items-center rounded-lg border border-edge bg-surface-2">
        <Mark className="h-5 w-5 text-ink-3" />
      </span>
      <div className="space-y-1">
        <div className="text-sm font-medium text-ink">{title}</div>
        {hint && <div className="text-xs text-ink-3">{hint}</div>}
      </div>
    </div>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-full bg-tag px-2 text-[11px] font-medium text-ink-2',
        className
      )}
    >
      {children}
    </span>
  );
}

export function StatCard({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-lg border border-edge bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium uppercase tracking-wider text-ink-2">{label}</div>
        {accent && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />}
      </div>
      <div
        className={cn(
          'mt-2 text-2xl font-semibold tracking-tight tabular-nums',
          accent ? 'text-accent-ink' : 'text-ink'
        )}
      >
        {value}
      </div>
    </div>
  );
}
