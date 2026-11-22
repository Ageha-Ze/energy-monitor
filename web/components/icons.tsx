import type { NavIcon } from '@/lib/nav';

const PATHS: Record<NavIcon, React.ReactNode> = {
  // Single-line diagram glyph: source, switch, load.
  system: (
    <>
      <circle cx="5" cy="12" r="2.5" />
      <path d="M7.5 12h3l4-3M15 12h1.5M16.5 7v10M16.5 12h3" />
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
  diag: (
    <>
      <path d="M2 12h4l2-5 4 10 2-5h8" />
    </>
  ),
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

/** Same tile and bolt as app/icon.svg. Colours come from --brand-tile and --brand-bolt so it reads on the sidebar in both themes. */
export function BrandGlyph({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect x="0" y="0" width="28" height="28" rx="6" className="brand-tile" />
      <path d="M15.5 4.5 7.5 15.5h5.25L11.5 23.5l8-11h-5.25z" className="brand-bolt" />
    </svg>
  );
}

/** Four corners pointing outward: enter fullscreen. */
export function ExpandGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </svg>
  );
}

/** Four corners pointing inward: leave fullscreen. */
export function ShrinkGlyph({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
    </svg>
  );
}
