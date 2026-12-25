'use client';
import { useMemo, useState, useSyncExternalStore } from 'react';
import type { RangeData } from 'energy-monitor-contract';
import { useRangeWindow } from '@/hooks/useRangeWindow';
import { useRemote } from '@/hooks/useRemote';
import { fmtNum, formatWibFull, resolutionLabel } from '@/lib/history-format';
import { PAGE_SIZE, newestFirst, pageSlice, tableResolution, toTableRow, type TableRow } from '@/lib/history-table';
import { emptyKeys, normalizeRange } from '@/lib/series';
import { ExportButtons } from '../ExportButtons';
import { RangePicker, SourceNote } from '../RangePicker';
import { EmptyState, Panel, Skeleton } from '../ui';

// Columns the current gateway does not send; hidden when the whole range has no value.
const OPTIONAL_KEYS = ['p', 'e_wh', 'pf'] as const;
type OptionalKey = (typeof OPTIONAL_KEYS)[number];

const HEADERS: ReadonlyArray<{ label: string; num?: boolean; optional?: OptionalKey }> = [
  { label: 'Waktu (WIB)' },
  { label: 'PLN V', num: true },
  { label: 'PLN A', num: true },
  { label: 'Tegangan (V)', num: true },
  { label: 'Arus (A)', num: true },
  { label: 'Daya (W)', num: true, optional: 'p' },
  { label: 'Energi (Wh)', num: true, optional: 'e_wh' },
  { label: 'Frek. (Hz)', num: true },
  { label: 'PF', num: true, optional: 'pf' },
  { label: 'Rack 01 °C', num: true },
  { label: 'Rack 01 %RH', num: true },
  { label: 'Rack 02 °C', num: true },
  { label: 'Rack 02 %RH', num: true },
  { label: 'Rack 03 °C', num: true },
  { label: 'Rack 03 %RH', num: true },
  { label: 'Kipas 1' },
  { label: 'Kipas 2' },
  { label: 'Kipas 3' },
  { label: 'CB01' },
];

const td = 'whitespace-nowrap px-2 py-1.5';
const tdNum = `${td} text-right num`;

function Row({ r, hidden }: { r: TableRow; hidden: readonly OptionalKey[] }) {
  const rack = (k: 0 | 1 | 2) => (
    <>
      <td className={`${tdNum} ${r.hot[k] ? 'room-hot font-semibold text-warn' : ''}`}>{r.temps[k]}</td>
      <td className={tdNum}>{r.hums[k]}</td>
    </>
  );
  return (
    <tr className="odd:bg-panel even:bg-panel-2">
      <th scope="row" className={`${td} text-left font-normal num`}>{r.time}</th>
      <td className={tdNum}>{r.plnV}</td>
      <td className={tdNum}>{r.plnI}</td>
      <td className={tdNum}>{r.v}</td>
      <td className={tdNum}>{r.i}</td>
      {hidden.includes('p') ? null : <td className={tdNum}>{r.p}</td>}
      {hidden.includes('e_wh') ? null : <td className={tdNum}>{r.e}</td>}
      <td className={tdNum}>{r.f}</td>
      {hidden.includes('pf') ? null : <td className={tdNum}>{r.pf}</td>}
      {rack(0)}
      {rack(1)}
      {rack(2)}
      {r.fans.map((f, k) => (
        <td key={k} className={`${td} ${f.on === false ? 'text-muted' : ''}`}>{f.text}</td>
      ))}
      <td className={`${td} ${r.mcb.open ? 'font-semibold text-crit' : ''}`}>{r.mcb.text}</td>
    </tr>
  );
}

const pageBtn =
  'h-8 r-btn border border-line bg-panel px-3 text-sm font-semibold hover:bg-panel-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

// Current time floored to the minute; 0 during server render so prerender stays stable.
const noopSubscribe = () => () => {};
function useNowMinute(): number {
  return useSyncExternalStore(
    noopSubscribe,
    () => Math.floor(Date.now() / 60000) * 60,
    () => 0,
  );
}

export function HistoricalView() {
  const range = useRangeWindow('24h');
  const { win } = range;
  const nowS = useNowMinute();
  const resolution = win ? tableResolution(win.from, win.to, Math.max(win.to, nowS)) : null;
  const url = win ? `/api/range?from=${win.from}&to=${win.to}&resolution=${resolution}` : null;
  const remote = useRemote<RangeData>(url, range.refreshMs);
  const data = remote.dataKey === url ? remote.data : null;
  const stale = remote.data !== null && remote.dataKey !== url;
  const rows = useMemo(() => (data ? newestFirst(normalizeRange(data).rows) : null), [data]);
  const hidden = useMemo(() => (rows ? emptyKeys(rows, OPTIONAL_KEYS) : []), [rows]);
  // Page belongs to a range; a new range starts at page 1.
  const [pageState, setPageState] = useState<{ url: string | null; page: number }>({ url: null, page: 1 });
  const page = pageState.url === url ? pageState.page : 1;
  const setPage = (p: number) => setPageState({ url, page: p });

  const view = rows ? pageSlice(rows, page) : null;
  const items = view ? view.items.map(toTableRow) : [];

  return (
    <Panel title="Historical Table" id="historical" bodyClassName="flex min-w-0 flex-col gap-3 p-3">
      <RangePicker range={range} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted" aria-live="polite">
        {win ? (
          <span>
            {formatWibFull(win.from)} sampai {formatWibFull(win.to)} WIB
          </span>
        ) : null}
        {data ? <span>Resolusi: {data.resolution === 'raw' ? 'Data mentah (tiap 5 detik)' : resolutionLabel(data.resolution)}</span> : null}
        {remote.loading || stale ? <span>Memuat riwayat...</span> : null}
        {remote.error ? <span className="text-crit">{remote.error}</span> : null}
        <SourceNote source={remote.source} />
        {win ? (
          <span className="ml-auto">
            <ExportButtons from={win.from} to={win.to} kinds={['readings']} resolution={resolution ?? undefined} />
          </span>
        ) : null}
      </div>

      {view && rows ? (
        rows.length === 0 ? (
          <EmptyState className="r-card border border-line bg-panel-2">Tidak ada data</EmptyState>
        ) : (
          <>
            <div className="max-h-[70vh] overflow-auto r-card border border-line">
              <table className={`w-full text-sm ${hidden.length === OPTIONAL_KEYS.length ? 'min-w-[1350px]' : 'min-w-[1600px]'}`}>
                <caption className="sr-only">Tabel pembacaan historis, terbaru di atas</caption>
                <thead className="sticky top-0 z-10">
                  <tr className="bg-head-cell text-[11px] font-bold uppercase tracking-wider text-white">
                    {HEADERS.filter((h) => !h.optional || !hidden.includes(h.optional)).map((h) => (
                      <th key={h.label} scope="col" className={`whitespace-nowrap bg-head-cell px-2 py-1.5 ${h.num ? 'text-right' : 'text-left'}`}>
                        {h.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {items.map((r) => (
                    <Row key={r.ts} r={r} hidden={hidden} />
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <button type="button" className={pageBtn} disabled={view.page <= 1} onClick={() => setPage(view.page - 1)}>
                Sebelumnya
              </button>
              <span className="num" aria-live="polite">
                Hal. {view.page} dari {view.pages}
              </span>
              <button type="button" className={pageBtn} disabled={view.page >= view.pages} onClick={() => setPage(view.page + 1)}>
                Berikutnya
              </button>
              <span className="text-muted">
                {fmtNum(rows.length, 0)} baris, {PAGE_SIZE} per halaman
              </span>
            </div>
          </>
        )
      ) : remote.error ? null : (
        <Skeleton className="block h-52 w-full" />
      )}
    </Panel>
  );
}
