import type { NavIcon } from '@/lib/nav';

const PATHS: Record<NavIcon, React.ReactNode> = {
  // Cabinet with four compartments.
  panel: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="1.5" />
      <path d="M7.5 4v16M12 4v16M16.5 4v16" />
    </>
  ),
  // Four rooms in a grid.
  rooms: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1" />
      <rect x="13" y="3" width="8" height="8" rx="1" />
      <rect x="3" y="13" width="8" height="8" rx="1" />
      <rect x="13" y="13" width="8" height="8" rx="1" />
    </>
  ),
  trend: <path d="M3 20h18M4 16l5-6 4 3 6-8" />,
  events: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  alarm: (
    <>
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
      <path d="M10 21h4" />
    </>
  ),
  export: <path d="M12 3v11m0 0 4-4m-4 4-4-4M4 15v5h16v-5" />,
  diag: <path d="M2 12h4l2-5 4 10 2-5h8" />,
};

export function NavGlyph({ icon, className = 'h-5 w-5' }: { icon: NavIcon; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[icon]}
    </svg>
  );
}

export function MenuGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

export function CloseGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** Same tile and cabinet as app/icon.svg. Colours come from --brand-tile and --brand-bolt. */
export function BrandGlyph({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect x="0" y="0" width="28" height="28" rx="6" className="brand-tile" />
      <rect x="6" y="6" width="16" height="16" rx="1.5" fill="none" strokeWidth="2" className="brand-stroke" />
      <path d="M11.3 6v16M16.7 6v16" strokeWidth="1.6" className="brand-stroke" />
    </svg>
  );
}

export function ExpandGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </svg>
  );
}

export function ShrinkGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
    </svg>
  );
}

/** Three-blade fan. Spins (CSS class fan-spin) when `spinning`. */
export function FanGlyph({ className = 'h-16 w-16', spinning = false }: { className?: string; spinning?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <circle cx="32" cy="32" r="29" fill="none" stroke="currentColor" strokeWidth="3" opacity="0.5" />
      <g className={spinning ? 'fan-spin' : undefined}>
        {[0, 120, 240].map((a) => (
          <path key={a} transform={`rotate(${a} 32 32)`} d="M32 32C27 24 27 12 32 8c7 3 9 14 0 24z" fill="currentColor" />
        ))}
        <circle cx="32" cy="32" r="4.5" fill="var(--panel)" stroke="currentColor" strokeWidth="2.5" />
      </g>
    </svg>
  );
}

export function ThermoGlyph({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z" />
      <path d="M12 9v7" />
    </svg>
  );
}

/** Miniature circuit breaker with a lever; `closed` puts the lever up. */
export function McbGlyph({ className = 'h-14 w-14', closed = true }: { className?: string; closed?: boolean }) {
  return (
    <svg viewBox="0 0 48 64" className={className} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="6" width="30" height="52" rx="3" />
      <rect x="18" y={closed ? 14 : 30} width="12" height="20" rx="1.5" fill="currentColor" fillOpacity="0.25" />
      <path d="M15 6V2M33 6V2M15 58v4M33 58v4" />
    </svg>
  );
}

export function RelayGlyph({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="7" width="8" height="10" rx="1" />
      <path d="M5 12h4M11 12h2M13 9l6 3.5M19 12.5V16M13 16h2" />
      <path d="M13 16v-1" />
    </svg>
  );
}

export function MeterGlyph({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M7 15a5 5 0 0 1 10 0M12 15l3-4" />
      <path d="M8 19h8" />
    </svg>
  );
}

export function DropGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />
    </svg>
  );
}

export function WarnGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path d="M12 2 1 21h22L12 2zm0 6 .9 7h-1.8L12 8zm0 9.2a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z" />
    </svg>
  );
}
