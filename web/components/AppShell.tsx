'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatAge, formatClock } from '@/lib/format';
import { linkTone } from '@/lib/tone';
import { NAV_ITEMS, isActivePath, navTitle } from '@/lib/nav';
import { documentTitle } from '@/lib/title';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useKiosk, useKioskEffects } from '@/hooks/useKiosk';
import { AlarmBanner } from './AlarmBanner';
import { BrandGlyph, CloseGlyph, MenuGlyph, NavGlyph } from './icons';
import { KioskToggle } from './KioskToggle';
import { useLive } from './LiveProvider';
import { ThemeToggle } from './ThemeToggle';
import { Led, TONE_DOT } from './ui';

const NAV_KEY = 'emon-nav';
const SYSTEM_NAME = 'Data Center Infrastructure Management';

function subscribeNav(cb: () => void): () => void {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-nav'] });
  return () => obs.disconnect();
}

const isCollapsed = () => document.documentElement.dataset.nav === 'collapsed';

function toggleCollapsed() {
  const next = !isCollapsed();
  if (next) document.documentElement.dataset.nav = 'collapsed';
  else delete document.documentElement.dataset.nav;
  try {
    localStorage.setItem(NAV_KEY, next ? 'collapsed' : 'open');
  } catch {
    // Storage may be blocked; the state still applies to this page view.
  }
}

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

function Sidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const pathname = usePathname();
  const { alarms } = useLive();
  return (
    <aside
      id="sidebar"
      aria-label="Menu utama"
      className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-side text-side-ink transition-transform duration-200 motion-reduce:transition-none lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:navx:w-56 lg:navc:w-14 ${
        open ? 'translate-x-0' : '-translate-x-full max-lg:invisible'
      }`}
    >
      <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-side-line px-3.5">
        <BrandGlyph className="h-7 w-7 shrink-0" />
        <div className="min-w-0 leading-tight lg:navc:sr-only">
          <div className="truncate text-sm font-bold tracking-wide">Panel Datacenter</div>
          <div className="truncate text-[11px] text-side-muted">Monitoring</div>
        </div>
        <button
          type="button"
          onClick={onNavigate}
          className={`ml-auto inline-flex h-8 w-8 items-center justify-center r-btn hover:bg-side-active lg:hidden ${focusRing}`}
          aria-label="Tutup menu"
        >
          <CloseGlyph />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto py-2">
        <ul className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const active = isActivePath(item.href, pathname);
            const badge = item.icon === 'alarm' && alarms.length > 0 ? alarms.length : null;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  title={item.label}
                  className={`relative mx-2 flex h-11 items-center gap-3 r-banner px-3 text-sm overflow-hidden font-medium lg:navc:justify-center lg:navc:px-0 ${focusRing} focus-visible:-outline-offset-2 ${
                    active ? 'bg-brand font-semibold text-brand-ink' : 'text-side-muted hover:bg-side-active/60 hover:text-side-ink'
                  }`}
                >
                  {active ? <span className="absolute inset-y-0 left-0 w-1 bg-white" aria-hidden="true" /> : null}
                  <NavGlyph icon={item.icon} className="h-5 w-5 shrink-0" />
                  <span className="truncate lg:navc:sr-only">{item.label}</span>
                  {badge !== null ? (
                    <span
                      className="ml-auto min-w-5 r-badge bg-cell-crit px-1 text-center text-xs font-bold leading-5 text-white lg:navc:absolute lg:navc:top-1 lg:navc:right-1 lg:navc:ml-0 lg:navc:min-w-4 lg:navc:text-[10px] lg:navc:leading-4"
                      aria-label={`${badge} alarm aktif`}
                    >
                      {badge}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}

function TopBar({ onMenu, menuOpen }: { onMenu: () => void; menuOpen: boolean }) {
  const pathname = usePathname();
  const { link, nowMs, cfg } = useLive();
  const collapsed = useSyncExternalStore(subscribeNav, isCollapsed, () => false);
  const tone = linkTone(link);
  const iconBtn = `h-9 w-9 items-center justify-center r-btn text-top-ink hover:bg-white/15 ${focusRing}`;

  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-2 border-b border-top-line bg-top text-top-ink px-2 sm:gap-3 sm:px-3">
      <button type="button" className={`${iconBtn} inline-flex lg:hidden`} onClick={onMenu} aria-expanded={menuOpen} aria-controls="sidebar" aria-label="Buka menu">
        <MenuGlyph />
      </button>
      <button
        type="button"
        className={`${iconBtn} hidden lg:inline-flex`}
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        aria-controls="sidebar"
        aria-label={collapsed ? 'Lebarkan menu' : 'Ciutkan menu'}
      >
        <MenuGlyph />
      </button>

      <div className="flex min-w-0 items-baseline gap-3">
        {isActivePath('/', pathname) ? (
          // The front page carries the system name; narrow screens have no room for it.
          <h1 className="truncate text-base font-bold tracking-tight sm:text-lg">
            <span className="lg:hidden">{navTitle(pathname)}</span>
            <span className="hidden lg:inline">{SYSTEM_NAME}</span>
          </h1>
        ) : (
          <>
            <h1 className="truncate text-base font-bold tracking-tight sm:text-lg">{navTitle(pathname)}</h1>
            <span className="hidden truncate text-sm text-top-small lg:inline">{SYSTEM_NAME}</span>
          </>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        {cfg.demo ? (
          <span className="hidden r-badge border border-load bg-panel px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-load sm:inline" title={cfg.demoReason ?? undefined}>
            Mode demo
          </span>
        ) : null}

        <div role="status" aria-live="polite" className="flex h-9 items-center gap-2 whitespace-nowrap r-btn bg-panel px-2.5 text-ink">
          <Led tone={TONE_DOT[tone]} pulse={link.state === 'online'} />
          <span className="text-xs font-bold uppercase tracking-wider sm:text-sm">{link.label}</span>
          {/* Minimum width so the header does not shift as the seconds change. */}
          <span className="hidden min-w-26 text-xs text-muted md:inline-block">
            {link.state === 'broker-down' || link.state === 'offline' || link.state === 'frozen' ? link.detail : `Data ${formatAge(link.ageS)}`}
          </span>
        </div>

        <div className="hidden h-9 items-center gap-1.5 whitespace-nowrap r-btn bg-panel px-2.5 text-ink sm:flex">
          <span className="num text-base font-semibold">{nowMs === null ? '--:--:--' : formatClock(Math.floor(nowMs / 1000))}</span>
          <span className="text-xs text-muted">WIB</span>
        </div>

        {isActivePath('/', pathname) ? <div className="r-btn bg-panel"><KioskToggle active={false} /></div> : null}
        <ThemeToggle />
      </div>
    </header>
  );
}

/** Kiosk mode: small clock and link status in the corner, plus the same toggle to leave. */
function KioskCorner() {
  const { link, nowMs, cfg } = useLive();
  const tone = linkTone(link);
  return (
    <div className="fixed right-2 bottom-2 z-30 flex items-center gap-3 r-card border border-line bg-panel/95 py-1 pr-1 pl-3 text-xs shadow-sm">
      {cfg.demo ? <span className="font-bold uppercase tracking-wider text-load">Mode demo</span> : null}
      <div role="status" aria-live="polite" className="flex items-center gap-2">
        <Led tone={TONE_DOT[tone]} pulse={link.state === 'online'} />
        <span className="font-bold uppercase tracking-wider">{link.label}</span>
      </div>
      <div className="num border-l border-line pl-3 text-sm font-semibold">
        {nowMs === null ? '--:--:--' : formatClock(Math.floor(nowMs / 1000))} <span className="font-sans text-[11px] font-normal text-muted">WIB</span>
      </div>
      <KioskToggle active className="h-8 w-8 border-l border-line" />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { cfg, alarms } = useLive();
  const pathname = usePathname();
  const kiosk = useKiosk();
  const fit = isActivePath('/', pathname);
  useDocumentTitle(documentTitle(navTitle(pathname), alarms));
  useKioskEffects(kiosk);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    // Kiosk keeps the same tree (only hides parts) so the page below does not remount when toggled.
    <div className={`flex min-h-screen ${kiosk ? 'kiosk' : ''} ${fit ? 'lg:h-dvh lg:min-h-0 lg:overflow-hidden' : kiosk ? 'lg:h-dvh' : ''}`}>
      <a href="#konten" className="sr-only z-50 bg-panel px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Lompat ke konten
      </a>
      {kiosk ? null : <Sidebar open={open} onNavigate={() => setOpen(false)} />}
      {open && !kiosk ? <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden="true" /> : null}

      <div className={`flex min-w-0 flex-1 flex-col ${kiosk || fit ? 'min-h-0' : ''}`}>
        {kiosk ? <KioskCorner /> : <TopBar onMenu={() => setOpen(true)} menuOpen={open} />}

        {cfg.demo && !kiosk ? (
          <p className="border-b border-line bg-panel-2 px-3 py-1.5 text-xs text-muted sm:px-4">
            <span className="font-bold text-load">Mode demo:</span> data contoh
          </p>
        ) : null}

        <main id="konten" className={`flex flex-1 flex-col gap-3 p-3 sm:p-4 ${fit ? 'lg:min-h-0 lg:gap-2 lg:overflow-hidden lg:p-3' : ''} ${kiosk ? `min-h-0 pb-14 ${fit ? '' : 'lg:overflow-auto'}` : ''}`}>
          <AlarmBanner alarms={alarms} compact={fit} />

          {children}
        </main>
      </div>
    </div>
  );
}
