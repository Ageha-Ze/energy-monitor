'use client';
import { useMemo } from 'react';
import type { RangeData } from 'energy-monitor-contract';
import { useRangeWindow } from '@/hooks/useRangeWindow';
import { useRemote } from '@/hooks/useRemote';
import { formatWibFull, resolutionLabel } from '@/lib/history-format';
import { normalizeRange } from '@/lib/series';
import { RangePicker, SourceNote } from '../RangePicker';
import { TrendCharts } from '../TrendCharts';
import { EmptyState, Panel } from '../ui';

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
          <EmptyState className="r-card border border-line bg-panel-2">Tidak ada data</EmptyState>
        ) : (
          <>
            <TrendCharts series={series} from={win.from} to={win.to} />
          </>
        )
      ) : (
        <div className="h-52" />
      )}
    </Panel>
  );
}
