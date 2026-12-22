import type { ReactNode } from 'react';
import type { EventSeverity } from '@/lib/contract';
import { SEVERITY_LABEL } from '@/lib/labels';
import type { Tone } from '@/lib/tone';

/** Rounded HMI panel with a thin title strip. */
export function Panel({
  title,
  right,
  children,
  className = '',
  bodyClassName = 'p-3',
  id,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section aria-labelledby={headingId} className={`flex min-w-0 flex-col overflow-hidden r-card border border-line bg-panel ${className}`}>
      <header className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-b border-line bg-panel-2 px-3 py-1.5">
        <h2 id={headingId} className="text-xs font-bold uppercase tracking-[0.12em] text-muted">
          {title}
        </h2>
        {right}
      </header>
      <div className={`flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-ok text-ok',
  warn: 'bg-warn text-warn',
  crit: 'bg-crit text-crit',
  idle: 'bg-idle text-idle',
};

/** Solid colored status cell (white text), like an HMI status table. */
export const TONE_CELL: Record<Tone, string> = {
  ok: 'bg-cell-ok text-white',
  warn: 'bg-cell-warn text-white',
  crit: 'bg-cell-crit text-white',
  idle: 'bg-cell-idle text-white',
};

export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-ok',
  warn: 'text-warn',
  crit: 'text-crit',
  idle: 'text-muted',
};

export function Led({ tone, pulse = false, label }: { tone: string; pulse?: boolean; label?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${tone} ${pulse ? 'led-pulse' : ''}`}
      style={{ boxShadow: '0 0 0 3px color-mix(in srgb, currentColor 20%, transparent)' }}
    />
  );
}

export function Cell({ tone, children, className = '' }: { tone: Tone; children: ReactNode; className?: string }) {
  return <span className={`inline-flex min-w-24 r-badge items-center justify-center px-2 py-1 text-xs font-bold uppercase tracking-wide ${TONE_CELL[tone]} ${className}`}>{children}</span>;
}

export const SEVERITY_TONE: Record<EventSeverity, Tone> = { info: 'idle', warning: 'warn', critical: 'crit' };

export function SeverityCell({ severity }: { severity: EventSeverity }) {
  return <Cell tone={SEVERITY_TONE[severity]}>{SEVERITY_LABEL[severity]}</Cell>;
}

/** Segmented control used for range presets and filters. */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: ReadonlyArray<{ key: K; label: string }>;
  value: K;
  onChange: (k: K) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap overflow-hidden r-btn border border-line">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={`h-8 border-r border-line px-3 text-sm font-semibold last:border-r-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
            value === o.key ? 'bg-brand text-brand-ink' : 'bg-panel text-muted hover:bg-panel-2 hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Grey placeholder bar shown while the first live data has not arrived. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`skel ${className}`} aria-hidden="true" />;
}

/** Quiet empty state: a small line icon and one short sentence. */
export function EmptyState({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-2 px-3 py-6 text-center text-sm text-muted ${className}`}>
      <svg viewBox="0 0 24 24" className="h-7 w-7 opacity-70" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="3" width="16" height="18" rx="1.5" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </svg>
      <p>{children}</p>
    </div>
  );
}
