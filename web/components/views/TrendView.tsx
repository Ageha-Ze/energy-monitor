'use client';
import { useEffect, useMemo, useState } from 'react';
import type { RangeResult } from '@/lib/contract';
import { formatDateTime } from '@/lib/format';
import { DEFAULT_RANGE, RANGE_PRESETS, presetFor, windowFor, type RangeKey } from '@/lib/ranges';
import { archiveNote, mergeSeries } from '@/lib/series';
import { useRemote } from '@/hooks/useRemote';
import { ExportButtons } from '../ExportButtons';
import { sameMode, useLive } from '../LiveProvider';
import { TrendCharts } from '../TrendCharts';
import { Panel, Segmented } from '../ui';

export function TrendView() {
  const { cfg, live, nowMs } = useLive();
  const [rangeKey, setRangeKey] = useState<RangeKey>(DEFAULT_RANGE);
  const [win, setWin] = useState<{ from: number; to: number } | null>(null);

  useEffect(() => {
    const update = () => setWin(windowFor(rangeKey, Math.floor(Date.now() / 1000)));
    const first = setTimeout(update, 0);
    const id = setInterval(update, presetFor(rangeKey).refreshS * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [rangeKey]);

  const history = useRemote<RangeResult>(win ? `/api/range?from=${win.from}&to=${win.to}` : null, 0);
  const historyData = sameMode(history, cfg.demo);
  const mismatch = history.source !== null && (history.source === 'demo') !== cfg.demo;

  // Visible window slides with the clock; never cut off the newest device sample.
  const span = presetFor(rangeKey).spanS;
  const nowS = nowMs === null ? null : Math.floor(nowMs / 1000);
  const visTo = nowS === null ? null : Math.max(nowS, (live.latest?.ts ?? 0) + 2);
  const visFrom = visTo === null ? null : visTo - span;

  const points = useMemo(() => {
    if (visFrom === null || visTo === null) return [];
    return mergeSeries({
      history: historyData?.points ?? [],
      bucketS: historyData?.bucket_s ?? 0,
      live: live.telemetry,
      from: visFrom,
      to: visTo + 1,
    });
  }, [historyData, live.telemetry, visFrom, visTo]);

  const archive = historyData ? archiveNote(historyData.available_from, historyData.from, formatDateTime) : null;
  const resolution = historyData
    ? historyData.downsample === 'raw'
      ? 'data mentah 2 detik'
      : `rata-rata per ${historyData.downsample.replace('m', ' menit').replace('h', ' jam')}`
    : null;

  return (
    <Panel
      title="Tren tegangan, arus, daya, dan SOC"
      id="trend"
      right={
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            options={RANGE_PRESETS.map((p) => ({ key: p.key, label: p.label }))}
            value={rangeKey}
            onChange={setRangeKey}
            label="Rentang waktu"
          />
          {win ? <ExportButtons from={win.from} to={win.to} /> : null}
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-live="polite">
        <span>Riwayat {resolution ?? 'belum dimuat'}, ditambah data live.</span>
        {history.loading ? <span>Memuat riwayat...</span> : null}
        {history.error ? <span className="text-crit">{history.error}</span> : null}
        {historyData && archive ? <span className="text-warn">{archive}</span> : null}
        {mismatch ? (
          <span className="text-warn">
            {cfg.demo ? 'Live dalam mode demo, riwayat nyata tidak dicampur.' : 'Apps Script belum dikonfigurasi di server, riwayat belum tersedia.'}
          </span>
        ) : null}
      </div>
      {visFrom !== null && visTo !== null ? <TrendCharts points={points} from={visFrom} to={visTo} /> : <div className="h-52" />}
    </Panel>
  );
}
