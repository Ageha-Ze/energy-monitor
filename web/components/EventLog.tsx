'use client';
import { useState } from 'react';
import type { EventSeverity, StoredEvent } from '@/lib/contract';
import { formatClock, formatDateTime, formatNumber, formatSigned } from '@/lib/format';
import { EVENT_LABEL, SEVERITY_LABEL, SOURCE_LABEL } from '@/lib/labels';
import { eventKey } from '@/lib/live';

const SEVERITY_TONE: Record<EventSeverity, string> = {
  info: 'border-util/50 text-util',
  warning: 'border-warn/60 text-warn',
  critical: 'border-crit/70 bg-crit/10 text-crit',
};

type Filter = 'all' | 'alert';

export function EventLog({ events, max = 60 }: { events: StoredEvent[]; max?: number }) {
  const [filter, setFilter] = useState<Filter>('all');
  const shown = (filter === 'all' ? events : events.filter((e) => e.severity !== 'info')).slice(0, max);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2" role="group" aria-label="Saring kejadian">
        {(
          [
            ['all', 'Semua'],
            ['alert', 'Peringatan dan kritis'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`rounded-md border px-3 py-1.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-util ${
              filter === key ? 'border-ink bg-ink text-panel' : 'border-line text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-md bg-panel-2 px-3 py-6 text-center text-sm text-muted ring-1 ring-line">
          Belum ada kejadian pada daftar ini.
        </p>
      ) : (
        <ol className="flex max-h-[420px] flex-col divide-y divide-line overflow-y-auto rounded-md ring-1 ring-line">
          {shown.map((e) => (
            <li key={eventKey(e)} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 bg-panel-2 px-3 py-2.5 sm:grid-cols-[88px_240px_minmax(0,1fr)]">
              <time dateTime={new Date(e.ts * 1000).toISOString()} title={formatDateTime(e.ts)} className="num text-sm font-medium">
                {formatClock(e.ts)}
              </time>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded border px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${SEVERITY_TONE[e.severity]}`}>
                  {SEVERITY_LABEL[e.severity]}
                </span>
                <span className="font-semibold">{EVENT_LABEL[e.type]}</span>
              </div>
              <div className="col-span-2 text-sm text-muted sm:col-span-1">
                {e.detail ? <span className="mr-3 text-ink">{e.detail}</span> : null}
                <span className="num text-xs">
                  Utility {formatNumber(e.snapshot.utility_v, 2)} V, baterai {formatNumber(e.snapshot.battery_v, 2)} V{' '}
                  {formatSigned(e.snapshot.battery_i, 2)} A, beban {formatNumber(e.snapshot.load_p, 1)} W, SOC{' '}
                  {formatNumber(e.snapshot.soc_pct, 1)} %, sumber {SOURCE_LABEL[e.snapshot.active_source]}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
