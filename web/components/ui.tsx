import type { ReactNode } from 'react';

export function Panel({
  title,
  right,
  children,
  className = '',
  bodyClassName = 'p-4',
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
    <section
      aria-labelledby={headingId}
      className={`flex flex-col rounded-lg border border-line bg-panel shadow-sm ${className}`}
    >
      <header className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 id={headingId} className="text-[13px] font-semibold uppercase tracking-[0.14em] text-muted">
          {title}
        </h2>
        {right}
      </header>
      <div className={`flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/** Big readout: value and unit, readable from across the room. */
export function Readout({
  value,
  unit,
  size = 'lg',
  tone,
}: {
  value: string;
  unit?: string;
  size?: 'xl' | 'lg' | 'md';
  tone?: string;
}) {
  const cls =
    size === 'xl' ? 'text-5xl sm:text-6xl' : size === 'lg' ? 'text-4xl sm:text-[2.75rem]' : 'text-2xl sm:text-3xl';
  return (
    <span className={`num inline-flex items-baseline gap-1.5 font-semibold leading-none ${cls} ${tone ?? 'text-ink'}`}>
      {value}
      {unit ? <span className="text-base font-medium text-muted sm:text-lg">{unit}</span> : null}
    </span>
  );
}

export function Led({ tone, pulse = false, label }: { tone: string; pulse?: boolean; label?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`inline-block h-3 w-3 shrink-0 rounded-full ${tone} ${pulse ? 'led-pulse' : ''}`}
      style={{ boxShadow: '0 0 0 3px color-mix(in srgb, currentColor 18%, transparent)' }}
    />
  );
}

export function Tag({ children, tone }: { children: ReactNode; tone: string }) {
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold uppercase tracking-wider ${tone}`}>
      {children}
    </span>
  );
}
