'use client';
import { useMemo } from 'react';
import type { RangeData } from 'energy-monitor-contract';
import { useRangeWindow } from '@/hooks/useRangeWindow';
import { useRemote } from '@/hooks/useRemote';
import { fmtNum, formatWibFull, resolutionLabel } from '@/lib/history-format';
import { energyUsedWh, normalizeRange, roomTempStat, statOf, ROOM_NUMBERS } from '@/lib/series';
import { RangePicker, SourceNote } from '../RangePicker';
import { TrendCharts } from '../TrendCharts';
import { EmptyState, Panel } from '../ui';

function Summary({ rows }: { rows: ReturnType<typeof normalizeRange>['rows'] }) {
  const power = statOf(rows, (r) => r.p);
  const energy = energyUsedWh(rows);
  const cell = 'px-2 py-1.5 num';
  return (
    <div className="overflow-x-auto border border-line">
      <table className="w-full min-w-[520px] text-sm">
        <caption className="sr-only">Ringkasan rentang terpilih</caption>
        <thead>
          <tr className="bg-head-cell text-left text-[11px] font-bold uppercase tracking-wider text-white">
            <th scope="col" className="px-2 py-1.5">Ringkasan</th>
            <th scope="col" className="px-2 py-1.5">Terendah</th>
            <th scope="col" className="px-2 py-1.5">Rata-rata</th>
            <th scope="col" className="px-2 py-1.5">Tertinggi</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {ROOM_NUMBERS.map((n) => {
            const s = roomTempStat(rows, n);
            return (
              <tr key={n} className="odd:bg-panel even:bg-panel-2">
                <th scope="row" className="px-2 py-1.5 text-left font-semibold">Suhu ruang {n}</th>
                <td className={cell}>{fmtNum(s.min)} °C</td>
                <td className={cell}>{fmtNum(s.avg)} °C</td>
                <td className={cell}>{fmtNum(s.max)} °C</td>
              </tr>
            );
          })}
          <tr className="odd:bg-panel even:bg-panel-2">
            <th scope="row" className="px-2 py-1.5 text-left font-semibold">Daya PZEM</th>
            <td className={cell}>{fmtNum(power.min)} W</td>
            <td className={cell}>{fmtNum(power.avg)} W</td>
            <td className={cell}>{fmtNum(power.max)} W</td>
          </tr>
          <tr className="odd:bg-panel even:bg-panel-2">
            <th scope="row" className="px-2 py-1.5 text-left font-semibold">Energi terpakai</th>
            <td className={cell} colSpan={3}>{energy === null ? '-' : `${fmtNum(energy, 0)} Wh (${fmtNum(energy / 1000, 3)} kWh)`}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function TrendView() {
  const range = useRangeWindow('24h');
  const { win } = range;
  const url = win ? `/api/range?from=${win.from}&to=${win.to}` : null;
  const remote = useRemote<RangeData>(url, range.refreshMs);
  // Ignore data that belongs to a previous range while the new one loads.
  const data = remote.dataKey === url ? remote.data : null;
  const series = useMemo(() => (data ? normalizeRange(data) : null), [data]);
  const stale = remote.data !== null && remote.dataKey !== url;

  return (
    <Panel title="Tren panel" id="trend" bodyClassName="flex flex-col gap-3 p-3">
      <RangePicker range={range} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-live="polite">
        {win ? (
          <span>
            {formatWibFull(win.from)} sampai {formatWibFull(win.to)} WIB
          </span>
        ) : null}
        {data ? <span>Resolusi: {resolutionLabel(data.resolution)}</span> : null}
        {remote.loading || stale ? <span>Memuat riwayat...</span> : null}
        {remote.error ? <span className="text-crit">{remote.error}</span> : null}
        <SourceNote source={remote.source} />
      </div>
      {series && win ? (
        series.rows.length === 0 ? (
          <EmptyState className="border border-line bg-panel-2">Belum ada data pada rentang ini.</EmptyState>
        ) : (
          <>
            <Summary rows={series.rows} />
            <TrendCharts series={series} from={win.from} to={win.to} />
          </>
        )
      ) : (
        <div className="h-52" />
      )}
    </Panel>
  );
}
