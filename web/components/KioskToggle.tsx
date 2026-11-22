'use client';
import { toggleKiosk } from '@/hooks/useKiosk';
import { ExpandGlyph, ShrinkGlyph } from './icons';

/** Same button enters and leaves kiosk mode; aria-pressed tells which state is active. */
export function KioskToggle({ active, className = '' }: { active: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => toggleKiosk(active)}
      aria-pressed={active}
      aria-label="Layar penuh"
      title={active ? 'Keluar dari layar penuh (Esc)' : 'Layar penuh untuk TV atau monitor'}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-sm text-muted hover:bg-panel-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${className}`}
    >
      {active ? <ShrinkGlyph /> : <ExpandGlyph />}
    </button>
  );
}
