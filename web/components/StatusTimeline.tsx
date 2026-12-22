import { formatSpan, formatWibFull } from '@/lib/history-format';
import { timelineSeconds, type TimelineSegment, type TimelineState } from '@/lib/series';

export interface TimelineRow {
  key: string;
  label: string;
  segments: TimelineSegment[];
  onLabel: string;
  offLabel: string;
  /** Color of the "off" state: idle for fans, critical for a tripped MCB. */
  offColor: string;
}

const COLOR: Record<'on', string> = { on: 'var(--ok)' };

function fill(state: TimelineState, offColor: string): string {
  if (state === 'on') return COLOR.on;
  if (state === 'off') return offColor;
  return 'transparent';
}

/** On/off strips for the window, aligned with the chart plot area (same left and right inset). */
export function StatusTimeline({ rows, from, to, hoverTs = null }: { rows: TimelineRow[]; from: number; to: number; hoverTs?: number | null }) {
  const span = to - from;
  return (
    <div className="flex flex-col gap-2 r-card border border-line bg-canvas p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Status kipas dan CB01</h3>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-4" style={{ background: 'var(--ok)' }} aria-hidden="true" />
            Menyala
          </li>
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-4" style={{ background: 'var(--idle)' }} aria-hidden="true" />
            Mati
          </li>
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-4" style={{ background: 'var(--crit)' }} aria-hidden="true" />
            CB01 terputus
          </li>
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-4 border border-dashed border-muted" aria-hidden="true" />
            Tidak ada data
          </li>
        </ul>
      </div>
      <div className="relative flex flex-col gap-2 pl-10 pr-2">
        {hoverTs !== null && hoverTs >= from && hoverTs <= to ? (
          <div className="pointer-events-none absolute inset-y-0 left-10 right-2" aria-hidden="true">
            <span className="absolute inset-y-0 w-px bg-muted opacity-70" style={{ left: `${((hoverTs - from) / span) * 100}%` }} />
          </div>
        ) : null}
        {rows.map((row) => {
          const on = timelineSeconds(row.segments, 'on');
          const off = timelineSeconds(row.segments, 'off');
          return (
            <div key={row.key}>
              <div className="relative mb-0.5 flex flex-wrap justify-between gap-x-3 bg-canvas text-xs">
                <span className="font-semibold">{row.label}</span>
                <span className="num text-muted">
                  {row.onLabel} {formatSpan(on)}, {row.offLabel} {formatSpan(off)}
                </span>
              </div>
              <div className="relative h-4 overflow-hidden r-badge border border-line bg-panel" role="img" aria-label={`${row.label}: ${row.onLabel} ${formatSpan(on)}, ${row.offLabel} ${formatSpan(off)}`}>
                {row.segments.map((s, k) => (
                  <span
                    key={k}
                    className="absolute top-0 h-full"
                    style={{
                      left: `${((s.from - from) / span) * 100}%`,
                      width: `${((s.to - s.from) / span) * 100}%`,
                      background: fill(s.state, row.offColor),
                    }}
                    title={`${s.state === 'on' ? row.onLabel : s.state === 'off' ? row.offLabel : 'tidak ada data'}, ${formatWibFull(s.from)} sampai ${formatWibFull(s.to)}`}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
