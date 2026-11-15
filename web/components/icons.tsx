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

export function BrandGlyph({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect x="1" y="1" width="26" height="26" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M15.5 5 8 15.5h5L12 23l7.5-10.5h-5z" fill="currentColor" />
    </svg>
  );
}
