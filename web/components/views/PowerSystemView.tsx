'use client';
import Link from 'next/link';
import { formatClock } from '@/lib/format';
import { EVENT_LABEL } from '@/lib/labels';
import { eventKey } from '@/lib/live';
import { useKiosk } from '@/hooks/useKiosk';
import { SeverityCell } from '../EventLog';
import { useLive } from '../LiveProvider';
import { DiagramLegend, SingleLineDiagram } from '../SingleLineDiagram';
import { MeasureTable, StatusTable } from '../StatusTables';
import { EmptyState, Panel } from '../ui';

export function PowerSystemView() {
  const { current, stale, link, events, live } = useLive();
  const kiosk = useKiosk();
  const recent = events.slice(0, 5);

  // Kiosk: only the diagram and the status table, filling the screen. Same tree, so nothing remounts on toggle.
  return (
    <div
      className={
        kiosk
          ? 'grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] lg:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1fr)_32rem]'
          : 'grid grid-cols-1 gap-3 xl:grid-cols-12'
      }
    >
      <Panel
        title="Diagram satu garis"
        id="sld"
        className={kiosk ? 'min-h-0' : 'xl:col-span-8'}
        bodyClassName={`flex flex-col gap-2 bg-canvas p-2 sm:p-3 ${kiosk ? 'min-h-0' : ''}`}
        right={stale ? <span className="text-xs font-semibold text-warn">Data basi</span> : null}
      >
        <SingleLineDiagram t={current} stale={stale} fit={kiosk} />
        <DiagramLegend stale={stale} />
      </Panel>

      <div className={`flex flex-col gap-3 ${kiosk ? 'min-h-0' : 'xl:col-span-4'}`}>
        <Panel title="Status sistem" id="status" bodyClassName="p-2">
          <StatusTable t={current} link={link} large={kiosk} />
        </Panel>
        {kiosk ? null : (
          <Panel title="Pengukuran" id="measure" bodyClassName={`p-2 ${stale ? 'opacity-70' : ''}`}>
            <MeasureTable t={current} history={live.telemetry} />
          </Panel>
        )}
        {kiosk ? null : (
          <Panel
            title="Kejadian terakhir"
            id="recent"
            bodyClassName="p-0"
            right={
              <Link href="/kejadian" className="text-xs font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                Lihat semua
              </Link>
            }
          >
            {recent.length === 0 ? (
              <EmptyState className="py-4">Belum ada kejadian.</EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {recent.map((e) => (
                  <li key={eventKey(e)} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                    <span className="num w-16 shrink-0 font-semibold">{formatClock(e.ts)}</span>
                    <SeverityCell severity={e.severity} />
                    <span className="truncate">{EVENT_LABEL[e.type]}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}
