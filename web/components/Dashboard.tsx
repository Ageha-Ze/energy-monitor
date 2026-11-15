'use client';
import { useEffect, useMemo, useState } from 'react';
import type { EventsResult, LatestResult, RangeResult } from '@/lib/contract';
import { publicConfig } from '@/lib/config';
import { activeAlarms, classifyLink, mergeEvents, otherDevices } from '@/lib/live';
import { RANGE_PRESETS, DEFAULT_RANGE, presetFor, windowFor, type RangeKey } from '@/lib/ranges';
import { formatDateTime } from '@/lib/format';
import { archiveNote, mergeSeries } from '@/lib/series';
import { useLiveFeed } from '@/hooks/useLiveFeed';
import { useNow } from '@/hooks/useNow';
import { useRemote, type RemoteState } from '@/hooks/useRemote';
import { AlarmBanner } from './AlarmBanner';
import { Diagnostics } from './Diagnostics';
import { EventLog } from './EventLog';
import { ExportButtons } from './ExportButtons';
import { Header } from './Header';
import { PowerFlow } from './PowerFlow';
import { SourcePanels, SummaryTiles } from './Summary';
import { TrendCharts } from './TrendCharts';
import { Panel } from './ui';

function sameMode<T>(r: RemoteState<T>, demo: boolean): T | null {
  return r.data !== null && (r.source === 'demo') === demo ? r.data : null;
}

export function Dashboard() {
  const cfg = publicConfig;
  const live = useLiveFeed(cfg);
  const nowMs = useNow(1000);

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

  const rangeUrl = win ? `/api/range?from=${win.from}&to=${win.to}` : null;
  const history = useRemote<RangeResult>(rangeUrl, 0);
  const remoteEvents = useRemote<EventsResult>('/api/events?limit=100', 60_000);
  const remoteLatest = useRemote<LatestResult>('/api/latest', 0);

  // Never mix demo and real data: remote data is used only when its source matches the live mode.
  const historyData = sameMode(history, cfg.demo);
  const eventsData = sameMode(remoteEvents, cfg.demo);
  const latestData = sameMode(remoteLatest, cfg.demo);
  const mismatch = history.source !== null && (history.source === 'demo') !== cfg.demo;

  const link = classifyLink({
    broker: live.broker,
    status: live.status,
    statusReceivedAtMs: live.statusReceivedAtMs,
    latest: live.latest,
    latestAdvancedAtMs: live.latestAdvancedAtMs,
    nowMs: nowMs ?? 0,
  });

  // Cards prefer live data; before the first live sample, show the last stored reading.
  const fromStore = live.latest === null && latestData?.reading != null;
  const current = live.latest ?? latestData?.reading ?? null;
  const stale = link.state !== 'online';
  const alarms = activeAlarms(current);
  const others = otherDevices(live);

  // Visible chart window slides with the clock; never cut off the newest device sample.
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

  const events = useMemo(
    () => mergeEvents(live.events, eventsData?.events ?? []),
    [live.events, eventsData],
  );

  const archive = historyData ? archiveNote(historyData.available_from, historyData.from, formatDateTime) : null;

  const resolution = historyData
    ? historyData.downsample === 'raw'
      ? 'data mentah 2 detik'
      : `rata-rata per ${historyData.downsample.replace('m', ' menit').replace('h', ' jam')}`
    : null;

  return (
    <div className="flex min-h-screen flex-col">
      <Header link={link} deviceId={live.deviceId ?? current?.device_id ?? null} nowMs={nowMs} demo={cfg.demo} demoReason={cfg.demoReason} />

      <main className="panel-grid flex-1">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6">
          {cfg.demo ? (
            <p className="rounded-md border border-load/40 bg-panel px-4 py-2 text-sm text-muted">
              <span className="font-semibold text-load">Mode demo.</span> Data dibangkitkan dari fixture kontrak karena {cfg.demoReason}. Satu
              siklus demo berlangsung 4 menit: PLN padam setelah 150 detik, ATS pindah ke baterai, lalu PLN pulih.
            </p>
          ) : null}

          <AlarmBanner alarms={alarms} stale={stale} />

          {others.length > 0 ? (
            <div role="alert" className="rounded-lg border-2 border-warn bg-warn/12 px-4 py-3">
              <div className="text-lg font-bold uppercase tracking-wider text-warn">Lebih dari satu perangkat terdeteksi</div>
              <p className="text-base text-ink">
                Dashboard mengikuti perangkat pertama, <span className="num font-semibold">{live.deviceId}</span>. Pesan dari{' '}
                <span className="num font-semibold">{others.join(', ')}</span> diabaikan. Topik ini bisa dipakai pihak lain; isi
                NEXT_PUBLIC_DEVICE_ID agar dashboard hanya mengikuti perangkat yang benar.
              </p>
            </div>
          ) : null}

          {fromStore ? (
            <p className="text-sm text-muted">Menampilkan pembacaan terakhir yang tersimpan sambil menunggu data live.</p>
          ) : null}

          <SummaryTiles t={current} stale={stale} />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Panel title="Diagram aliran daya" className="lg:col-span-7" id="flow">
              <PowerFlow t={current} stale={stale} />
            </Panel>
            <div className="lg:col-span-5">
              <SourcePanels t={current} stale={stale} />
            </div>
          </div>

          <Panel
            title="Tren tegangan, arus, dan daya"
            id="trend"
            right={
              <div className="flex flex-wrap items-center gap-3">
                <div role="group" aria-label="Rentang waktu" className="flex overflow-hidden rounded-md border border-line">
                  {RANGE_PRESETS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      aria-pressed={rangeKey === p.key}
                      onClick={() => setRangeKey(p.key)}
                      className={`h-9 px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-util ${
                        rangeKey === p.key ? 'bg-ink text-panel' : 'text-muted hover:bg-panel-2 hover:text-ink'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                {win ? <ExportButtons from={win.from} to={win.to} /> : null}
              </div>
            }
          >
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted" aria-live="polite">
              <span>Riwayat {resolution ?? 'belum dimuat'}, ditambah data live.</span>
              {history.loading ? <span>Memuat riwayat...</span> : null}
              {history.error ? <span className="text-crit">{history.error}</span> : null}
              {historyData && archive ? <span className="text-warn">{archive}</span> : null}
              {mismatch ? (
                <span className="text-warn">
                  {cfg.demo
                    ? 'Live dalam mode demo, riwayat nyata tidak dicampur.'
                    : 'Apps Script belum dikonfigurasi di server, riwayat belum tersedia.'}
                </span>
              ) : null}
            </div>
            {visFrom !== null && visTo !== null ? (
              <TrendCharts points={points} from={visFrom} to={visTo} />
            ) : (
              <div className="h-52" />
            )}
          </Panel>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Panel
              title="Log kejadian"
              className="lg:col-span-8"
              id="events"
              right={remoteEvents.error ? <span className="text-sm text-crit">{remoteEvents.error}</span> : null}
            >
              <EventLog events={events} />
            </Panel>
            <Panel title="Diagnostik koneksi" className="lg:col-span-4" id="diag">
              <Diagnostics
                t={current}
                status={live.status}
                stats={live.stats}
                mqttUrl={cfg.mqttUrl}
                demo={cfg.demo}
                historySource={history.source}
              />
            </Panel>
          </div>
        </div>
      </main>

      <footer className="border-t border-line bg-panel">
        <div className="mx-auto max-w-[1600px] px-4 py-3 text-sm text-muted sm:px-6">
          Dashboard hanya baca. Tidak ada perintah kontrol yang dikirim ke perangkat. Waktu ditampilkan dalam WIB.
        </div>
      </footer>
    </div>
  );
}
