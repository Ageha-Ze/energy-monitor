'use client';
import { formatAge, formatDateTime } from '@/lib/format';
import type { LinkInfo } from '@/lib/live';
import { ThemeToggle } from './ThemeToggle';
import { Led } from './ui';

const LINK_TONE: Record<LinkInfo['state'], { led: string; text: string; box: string }> = {
  online: { led: 'bg-ok text-ok', text: 'text-ok', box: 'border-ok/50' },
  stale: { led: 'bg-warn text-warn', text: 'text-warn', box: 'border-warn/60' },
  offline: { led: 'bg-crit text-crit', text: 'text-crit', box: 'border-crit/60' },
  waiting: { led: 'bg-idle text-idle', text: 'text-muted', box: 'border-line' },
  'broker-down': { led: 'bg-crit text-crit', text: 'text-crit', box: 'border-crit/60' },
};

export function Header({
  link,
  deviceId,
  nowMs,
  demo,
  demoReason,
}: {
  link: LinkInfo;
  deviceId: string | null;
  nowMs: number | null;
  demo: boolean;
  demoReason: string | null;
}) {
  const tone = LINK_TONE[link.state];
  return (
    <header className="border-b border-line bg-panel">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <svg viewBox="0 0 32 32" className="h-9 w-9 shrink-0 text-util" aria-hidden="true">
            <rect x="1.5" y="1.5" width="29" height="29" rx="6" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M18 5 9 18h6l-1 9 9-13h-6z" fill="currentColor" />
          </svg>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold leading-tight tracking-tight sm:text-xl">
              Panel Monitoring Daya DC 12 V
            </h1>
            <p className="truncate text-sm text-muted">
              Distribusi daya dan cadangan baterai, perangkat{' '}
              <span className="num font-medium text-ink">{deviceId ?? 'belum terdeteksi'}</span>
            </p>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-3">
          {demo ? (
            <span
              className="rounded-md border border-load/60 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-load"
              title={demoReason ?? undefined}
            >
              Mode demo
            </span>
          ) : null}

          <div
            role="status"
            aria-live="polite"
            className={`flex items-center gap-3 rounded-md border bg-panel-2 px-3 py-1.5 ${tone.box}`}
          >
            <Led tone={tone.led} pulse={link.state === 'online'} />
            <div className="leading-tight">
              <div className={`text-sm font-bold uppercase tracking-wider ${tone.text}`}>{link.label}</div>
              <div className="text-xs text-muted">
                {link.state === 'broker-down' || link.state === 'offline' ? link.detail : `Data terakhir ${formatAge(link.ageS)}`}
              </div>
            </div>
          </div>

          <div className="hidden text-right leading-tight md:block">
            <div className="num text-sm font-medium">{nowMs === null ? '-' : formatDateTime(Math.floor(nowMs / 1000))}</div>
            <div className="text-xs text-muted">Waktu panel</div>
          </div>

          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
