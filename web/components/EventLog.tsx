'use client';
import { useState } from 'react';
import type { EventSeverity, StoredEvent } from '@/lib/contract';
import { formatClock, formatDateTime, formatNumber, formatSigned } from '@/lib/format';
import { EVENT_LABEL, SEVERITY_LABEL, SOURCE_LABEL } from '@/lib/labels';
import { eventKey } from '@/lib/live';
import { Segmented, TONE_CELL } from './ui';

export const SEVERITY_TONE: Record<EventSeverity, 'idle' | 'warn' | 'crit'> = {
  info: 'idle',
  warning: 'warn',
  critical: 'crit',
};

export function SeverityCell({ severity }: { severity: EventSeverity }) {
  return (
    <span className={`inline-block min-w-20 px-1.5 py-0.5 text-center text-[11px] font-bold uppercase tracking-wider ${TONE_CELL[SEVERITY_TONE[severity]]}`}>
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

type Filter = 'all' | 'alert';

const FILTERS = [
  { key: 'all', label: 'Semua' },
  { key: 'alert', label: 'Peringatan dan kritis' },
] as const;

const th = 'sticky top-0 z-10 bg-head-cell px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider text-white';

export function EventLog({ events, max = 300 }: { events: StoredEvent[]; max?: number }) {
  const [filter, setFilter] = useState<Filter>('all');
  const shown = (filter === 'all' ? events : events.filter((e) => e.severity !== 'info')).slice(0, max);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented options={FILTERS} value={filter} onChange={setFilter} label="Saring kejadian" />
        <span className="text-xs text-muted" aria-live="polite">
          {shown.length} kejadian ditampilkan
        </span>
      </div>

      {shown.length === 0 ? (
        <p className="border border-line bg-panel-2 px-3 py-6 text-center text-sm text-muted">Belum ada kejadian pada daftar ini.</p>
      ) : (
        <div className="max-h-[70vh] overflow-auto border border-line">
          <table className="w-full min-w-[760px] text-sm">
            <caption className="sr-only">Log kejadian, terbaru di atas</caption>
            <thead>
              <tr>
                <th scope="col" className={th}>
                  Waktu (WIB)
                </th>
                <th scope="col" className={th}>
                  Tingkat
                </th>
                <th scope="col" className={th}>
                  Kejadian
                </th>
                <th scope="col" className={th}>
                  Cuplikan saat kejadian
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((e) => (
                <tr key={eventKey(e)} className="odd:bg-panel even:bg-panel-2 align-top">
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <time dateTime={new Date(e.ts * 1000).toISOString()} title={formatDateTime(e.ts)} className="num font-semibold">
                      {formatClock(e.ts)}
                    </time>
                    <div className="num text-[11px] text-muted">{formatDateTime(e.ts).slice(0, 10)}</div>
                  </td>
                  <td className="px-2 py-1.5">
                    <SeverityCell severity={e.severity} />
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="font-semibold">{EVENT_LABEL[e.type]}</div>
                    {e.detail ? <div className="text-xs text-muted">{e.detail}</div> : null}
                  </td>
                  <td className="num px-2 py-1.5 text-xs text-muted">
                    Utility {formatNumber(e.snapshot.utility_v, 2)} V, baterai {formatNumber(e.snapshot.battery_v, 2)} V{' '}
                    {formatSigned(e.snapshot.battery_i, 2)} A, beban {formatNumber(e.snapshot.load_p, 1)} W, SOC {formatNumber(e.snapshot.soc_pct, 1)} %,
                    sumber {SOURCE_LABEL[e.snapshot.active_source]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
