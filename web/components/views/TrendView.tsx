'use client';
import { useMemo, useState } from 'react';
import type { RangeData } from 'energy-monitor-contract';
import { useRangeWindow } from '@/hooks/useRangeWindow';
import { useRemote } from '@/hooks/useRemote';
import { useTrendCards } from '@/hooks/useTrendCards';
import { MAX_CARDS, newCardId } from '@/lib/trend-cards';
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
  const { cards, update, reset } = useTrendCards();
  const [editing, setEditing] = useState(false);
  const stale = remote.data !== null && remote.dataKey !== url;

  return (
    <Panel
      title="Tren panel"
      id="trend"
      bodyClassName="flex flex-col gap-3 p-3"
      right={
        <button
          type="button"
          aria-pressed={editing}
          onClick={() => setEditing((v) => !v)}
          className="h-7 r-btn border border-line bg-panel px-2.5 text-xs font-semibold hover:bg-panel-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {editing ? 'Selesai' : 'Atur kartu'}
        </button>
      }
    >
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
      {editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={cards.length >= MAX_CARDS}
            onClick={() => update([...cards, { id: newCardId(cards), params: [] }])}
            className="h-8 r-btn border border-line bg-brand px-3 text-xs font-semibold text-brand-ink hover:brightness-95 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            + Tambah kartu
          </button>
          <button type="button" onClick={reset} className="h-8 r-btn border border-line bg-panel px-3 text-xs font-semibold hover:bg-panel-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            Reset ke awal
          </button>
          <span className="text-xs text-muted">Maks. 2 satuan per kartu (sumbu kiri dan kanan)</span>
        </div>
      ) : null}
      {series && win ? (
        series.rows.length === 0 ? (
          <EmptyState className="r-card border border-line bg-panel-2">Tidak ada data</EmptyState>
        ) : (
          <>
            <TrendCharts series={series} from={win.from} to={win.to} cards={cards} editing={editing} onChange={update} />
          </>
        )
      ) : (
        <div className="h-52" />
      )}
    </Panel>
  );
}
