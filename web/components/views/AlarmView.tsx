'use client';
import { useMemo } from 'react';
import { ALARM_TITLE, alarmHistory, formatDuration } from '@/lib/alarms';
import { formatClock, formatDateTime } from '@/lib/format';
import { SeverityCell } from '../EventLog';
import { useLive } from '../LiveProvider';
import { Cell, Panel } from '../ui';

const th = 'bg-head-cell px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider text-white';

export function AlarmView() {
  const { alarms, events, eventsError, stale, current } = useLive();
  const history = useMemo(() => alarmHistory(events), [events]);

  return (
    <div className="flex flex-col gap-3">
      <Panel
        title="Alarm aktif"
        id="active"
        bodyClassName="p-2"
        right={stale && current ? <span className="text-xs font-semibold text-warn">Berdasarkan data terakhir, data sedang basi</span> : null}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-separate border-spacing-y-1 text-sm">
            <caption className="sr-only">Alarm aktif dari telemetry terbaru</caption>
            <thead>
              <tr>
                <th scope="col" className={th}>
                  Alarm
                </th>
                <th scope="col" className={th}>
                  Tingkat
                </th>
                <th scope="col" className={th}>
                  Keterangan
                </th>
              </tr>
            </thead>
            <tbody>
              {current === null ? (
                <tr>
                  <td colSpan={3} className="bg-panel-2 px-2 py-2 text-muted">
                    Menunggu data dari perangkat.
                  </td>
                </tr>
              ) : alarms.length === 0 ? (
                <tr>
                  <td className="px-0">
                    <Cell tone="ok">Normal</Cell>
                  </td>
                  <td colSpan={2} className="bg-panel-2 px-2 py-1">
                    Tidak ada alarm aktif.
                  </td>
                </tr>
              ) : (
                alarms.map((a) => (
                  <tr key={a.key}>
                    <th scope="row" className="bg-panel-2 px-2 py-1 text-left font-bold">
                      {a.title}
                    </th>
                    <td className="px-1">
                      <SeverityCell severity={a.severity} />
                    </td>
                    <td className="bg-panel-2 px-2 py-1">{a.message}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Riwayat alarm"
        id="history"
        right={eventsError ? <span className="text-xs text-crit">{eventsError}</span> : <span className="text-xs text-muted">Diturunkan dari log kejadian</span>}
      >
        {history.length === 0 ? (
          <p className="border border-line bg-panel-2 px-3 py-6 text-center text-sm text-muted">Belum ada alarm pada log kejadian.</p>
        ) : (
          <div className="max-h-[60vh] overflow-auto border border-line">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Riwayat alarm, terbaru di atas</caption>
              <thead>
                <tr>
                  <th scope="col" className={`${th} sticky top-0`}>
                    Waktu (WIB)
                  </th>
                  <th scope="col" className={`${th} sticky top-0`}>
                    Alarm
                  </th>
                  <th scope="col" className={`${th} sticky top-0`}>
                    Tingkat
                  </th>
                  <th scope="col" className={`${th} sticky top-0`}>
                    Kondisi
                  </th>
                  <th scope="col" className={`${th} sticky top-0 text-right`}>
                    Durasi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((r) => (
                  <tr key={r.key} className="odd:bg-panel even:bg-panel-2">
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <time dateTime={new Date(r.ts * 1000).toISOString()} title={formatDateTime(r.ts)} className="num font-semibold">
                        {formatClock(r.ts)}
                      </time>{' '}
                      <span className="num text-[11px] text-muted">{formatDateTime(r.ts).slice(0, 10)}</span>
                    </td>
                    <td className="px-2 py-1.5 font-semibold">{ALARM_TITLE[r.alarm]}</td>
                    <td className="px-2 py-1.5">
                      <SeverityCell severity={r.severity} />
                    </td>
                    <td className="px-2 py-1.5">
                      <span className={r.phase === 'raised' ? 'font-bold text-crit' : 'font-semibold text-ok'}>
                        {r.phase === 'raised' ? 'Muncul' : 'Normal kembali'}
                      </span>
                    </td>
                    <td className="num px-2 py-1.5 text-right">{formatDuration(r.durationS)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
