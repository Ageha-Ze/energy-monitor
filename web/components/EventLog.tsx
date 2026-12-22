'use client';
import type { EventSeverity, PanelEvent } from 'energy-monitor-contract';
import { EVENT_TYPE_LABEL, SEVERITY_LABEL, displayDetail, eventKey, roomLabel } from '@/lib/event-labels';
import { formatWibFull } from '@/lib/history-format';
import { EmptyState, TONE_CELL } from './ui';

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

const th = 'sticky top-0 z-10 bg-head-cell px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider text-white';

export function EventLog({ events }: { events: readonly PanelEvent[] }) {
  if (events.length === 0) {
    return <EmptyState className="r-card border border-line bg-panel-2">Tidak ada kejadian</EmptyState>;
  }
  return (
    <div className="max-h-[70vh] overflow-auto r-card border border-line">
      <table className="w-full min-w-[680px] text-sm">
        <caption className="sr-only">Daftar kejadian, terbaru di atas</caption>
        <thead>
          <tr>
            <th scope="col" className={th}>Waktu (WIB)</th>
            <th scope="col" className={th}>Tingkat</th>
            <th scope="col" className={th}>Rack</th>
            <th scope="col" className={th}>Kejadian</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {events.map((e) => (
            <tr key={eventKey(e)} className="odd:bg-panel even:bg-panel-2 align-top">
              <td className="num whitespace-nowrap px-2 py-1.5 font-semibold">{formatWibFull(e.ts)}</td>
              <td className="px-2 py-1.5">
                <SeverityCell severity={e.severity} />
              </td>
              <td className="whitespace-nowrap px-2 py-1.5">{roomLabel(e.room)}</td>
              <td className="px-2 py-1.5">
                <div className="font-semibold">{EVENT_TYPE_LABEL[e.type] ?? e.type}</div>
                {e.detail ? <div className="text-xs text-muted">{displayDetail(e.detail)}</div> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
