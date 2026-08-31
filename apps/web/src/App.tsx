import { useEffect, useState } from 'react';
import { Routes, Route, NavLink, useNavigate } from 'react-router-dom';
import { Overview } from './pages/Overview';
import { Runs } from './pages/Runs';
import { RunDetail } from './pages/RunDetail';
import { Costs } from './pages/Costs';
import { cn } from './components/ui';
import { listRuns } from './lib/api';
import { fmtUsd, fmtTokens } from './lib/format';
import { requestStartRun } from './lib/startRun';
import type { RunRecord } from '@endura/shared';

function GridIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={cn('h-4 w-4', className)}>
      <rect x="2" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9" y="2" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9" y="9" width="5" height="5" rx="1" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function ListIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={cn('h-4 w-4', className)}>
      <path d="M5 4h9M5 8h9M5 12h9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="2.5" cy="4" r="0.75" fill="currentColor" />
      <circle cx="2.5" cy="8" r="0.75" fill="currentColor" />
      <circle cx="2.5" cy="12" r="0.75" fill="currentColor" />
    </svg>
  );
}

function ChartIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={cn('h-4 w-4', className)}>
      <path
        d="M2 13h12M4 11v-3M8 11V5M12 11V7"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SidebarLink({
  to,
  label,
  icon: Icon,
  end = false,
  badge,
}: {
  to: string;
  label: string;
  icon: (p: { className?: string }) => React.ReactElement;
  end?: boolean;
  badge?: number;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors duration-150',
          isActive
            ? 'bg-nav text-ink before:absolute before:left-0 before:top-1/2 before:h-4 before:w-0.5 before:-translate-y-1/2 before:rounded-full before:bg-emerald-400'
            : 'text-ink-2 hover:bg-hover hover:text-ink'
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className={cn('h-4 w-4', isActive ? 'text-emerald-500' : 'text-ink-3')} />
          {label}
          {badge != null && badge > 0 && (
            <span className="ml-auto rounded-full bg-emerald-500/15 px-1.5 py-px text-[11px] font-medium tabular-nums text-accent-ink">
              {badge}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

function NewRunButton() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => {
        navigate('/runs');
        requestStartRun();
      }}
      className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 text-sm font-medium text-zinc-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors duration-150 hover:bg-emerald-400"
    >
      New run
    </button>
  );
}

function RuntimeStats() {
  const [runs, setRuns] = useState<RunRecord[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const all = await listRuns();
        if (!cancelled) setRuns(all);
      } catch {
        // keep last snapshot
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 20_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  if (!runs) return null;

  const totalCost = runs.reduce((a, b) => a + b.total_cost_usd, 0);
  const completed = runs.filter((r) => r.status === 'completed').length;
  const failed = runs.filter((r) => r.status === 'failed').length;
  const running = runs.filter((r) => r.status === 'running').length;
  const success =
    completed + failed > 0 ? Math.round((completed / (completed + failed)) * 100) : null;

  const cells = [
    { label: 'Runs', value: fmtTokens(runs.length) },
    { label: 'Cost', value: fmtUsd(totalCost) },
    { label: 'Success', value: success === null ? '—' : `${success}%` },
    { label: 'Running', value: fmtTokens(running) },
  ];

  return (
    <div className="mx-3 mt-auto mb-3 rounded-lg border border-edge bg-surface p-3">
      <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">
        Runtime
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        {cells.map((cell) => (
          <div key={cell.label}>
            <div className="text-[11px] text-ink-3">{cell.label}</div>
            <div className="font-mono text-xs font-medium tabular-nums text-ink">{cell.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Sidebar() {
  const [running, setRunning] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const runs = await listRuns('running');
        if (!cancelled) setRunning(runs.length);
      } catch {
        // keep last known count
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 15_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  return (
    <aside className="hidden lg:block lg:w-64 lg:shrink-0">
      <div className="relative sticky top-6 flex h-[calc(100vh-3rem)] flex-col rounded-r-2xl border border-l-0 border-edge bg-panel shadow-[var(--shadow-island)] backdrop-blur-xl after:absolute after:inset-x-8 after:top-0 after:h-px after:bg-gradient-to-r after:from-transparent after:via-emerald-500/30 after:to-transparent">
        <div className="px-5 pt-4">
          <img src="/logo.png" alt="Endura" className="h-12 w-auto" />
        </div>

        <div className="px-3 pt-5">
          <NewRunButton />
        </div>

        <nav className="mt-6 flex flex-col gap-1 px-3" aria-label="Primary">
          <div className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-3">
            Monitor
          </div>
          <SidebarLink to="/" label="Overview" icon={GridIcon} end />
          <SidebarLink to="/runs" label="Runs" icon={ListIcon} badge={running} />
          <SidebarLink to="/costs" label="Costs" icon={ChartIcon} />
        </nav>

        <RuntimeStats />
      </div>
    </aside>
  );
}

function Header() {
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'relative inline-flex h-16 items-center px-3 text-sm font-medium transition-colors duration-150',
      isActive ? 'text-ink' : 'text-ink-2 hover:text-ink'
    );

  const indicatorClass = (isActive: boolean) =>
    cn(
      'absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-emerald-400 transition-opacity duration-150',
      isActive ? 'opacity-100' : 'opacity-0'
    );

  const links = [
    { to: '/', label: 'Overview', end: true },
    { to: '/runs', label: 'Runs' },
    { to: '/costs', label: 'Costs' },
  ];

  return (
    <header className="sticky top-0 z-10 bg-panel backdrop-blur after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-gradient-to-r after:from-emerald-500/40 after:via-edge after:to-transparent lg:hidden">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <img src="/logo.png" alt="Endura" className="h-7 w-auto" />
        <nav className="flex items-center" aria-label="Primary">
          {links.map((link) => (
            <NavLink to={link.to} className={linkClass} end={link.end ?? false} key={link.to}>
              {({ isActive }) => (
                <>
                  {link.label}
                  <span className={indicatorClass(isActive)} aria-hidden="true" />
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>
    </header>
  );
}

export default function App() {
  return (
    <div className="min-h-screen">
      <Header />
      <div className="mx-auto flex max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
        <Sidebar />
        <main className="min-w-0 flex-1 lg:pl-6">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/runs" element={<Runs />} />
            <Route path="/runs/:id" element={<RunDetail />} />
            <Route path="/costs" element={<Costs />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
