import { useId, type ReactNode } from 'react';
import { cn } from './ui';

/** Vertical bar strip — single accent hue, max value emphasized. */
export function Bars({
  data,
  height = 112,
  format,
}: {
  data: Array<{ label: string; value: number }>;
  height?: number;
  format: (value: number) => string;
}) {
  const max = data.reduce((a, b) => Math.max(a, b.value), 0);
  return (
    <div className="flex items-end gap-1" style={{ height }} role="img">
      {data.map((item) => {
        const isMax = max > 0 && item.value === max;
        return (
          <div
            key={item.label}
            title={`${item.label} — ${format(item.value)}`}
            className={cn(
              'min-w-0 flex-1 rounded-t-sm transition-colors duration-150',
              isMax ? 'bg-emerald-400/90' : 'bg-emerald-400/40 hover:bg-emerald-400/60'
            )}
            style={{ height: `${max > 0 ? Math.max((item.value / max) * 100, 1) : 0}%` }}
          />
        );
      })}
    </div>
  );
}

/** Donut chart — segments render as arcs; center shows a value + label. */
export function Donut({
  segments,
  size = 168,
  thickness = 18,
  centerValue,
  centerLabel,
}: {
  segments: Array<{ label: string; value: number; color: string }>;
  size?: number;
  thickness?: number;
  centerValue: ReactNode;
  centerLabel: string;
}) {
  const total = segments.reduce((a, b) => a + b.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" role="img">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-edge)"
          strokeWidth={thickness}
        />
        {total > 0 &&
          segments.map((s) => {
            const len = (s.value / total) * c;
            const el = (
              <circle
                key={s.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={thickness}
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
              />
            );
            offset += len;
            return el;
          })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div className="space-y-0.5">
          <div className="text-2xl font-semibold tracking-tight tabular-nums text-ink">
            {centerValue}
          </div>
          <div className="text-xs text-ink-3">{centerLabel}</div>
        </div>
      </div>
    </div>
  );
}

export function DonutLegend({
  segments,
}: {
  segments: Array<{ label: string; value: number; color: string }>;
}) {
  const total = segments.reduce((a, b) => a + b.value, 0);
  return (
    <ul className="w-full space-y-2">
      {segments.map((s) => (
        <li key={s.label} className="flex items-center gap-2 text-sm">
          <span
            className="h-2 w-2 rounded-full"
            style={{ background: s.color }}
            aria-hidden="true"
          />
          <span className="text-ink-2">{s.label}</span>
          <span className="ml-auto font-mono text-xs tabular-nums text-ink">{s.value}</span>
          <span className="w-10 text-right font-mono text-xs tabular-nums text-ink-3">
            {total > 0 ? `${Math.round((s.value / total) * 100)}%` : '—'}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Area trend — polyline + soft gradient fill, last point highlighted. */
export function Trend({
  points,
  height = 112,
  stroke = '#34d399',
  format,
}: {
  points: Array<{ label: string; value: number }>;
  height?: number;
  stroke?: string;
  format: (value: number) => string;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const w = 100;
  const h = 40;
  const max = points.reduce((a, b) => Math.max(a, b.value), 1);
  const pts = points.map((p, i) => ({
    x: points.length > 1 ? (i / (points.length - 1)) * w : w / 2,
    y: h - (p.value / max) * (h - 4) - 2,
    ...p,
  }));
  if (pts.length === 0) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last) return null;
  const line = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(' ');
  const area = `${line} L ${last.x.toFixed(2)} ${h} L ${first.x.toFixed(2)} ${h} Z`;

  return (
    <div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        className="h-auto w-full"
        style={{ height }}
        role="img"
      >
        <defs>
          <linearGradient id={`trend-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#trend-${id})`} />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx={last.x} cy={last.y} r="2.2" fill={stroke} />
      </svg>
      <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-ink-3">
        <span>{format(first.value)}</span>
        <span>{format(last.value)}</span>
      </div>
    </div>
  );
}
