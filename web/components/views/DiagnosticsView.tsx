'use client';
import { useMemo } from 'react';
import { formatAge, formatDateTime, formatNumber } from '@/lib/format';
import { intervalStats, type BrokerState } from '@/lib/live';
import { useLive } from '../LiveProvider';
import { Cell, Panel } from './../ui';

const BROKER_TEXT: Record<BrokerState, string> = {
  idle: 'Belum dimulai',
  connecting: 'Menghubungkan',
  connected: 'Terhubung',
  reconnecting: 'Menyambung ulang',
  offline: 'Terputus',
  error: 'Galat koneksi',
};

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-2 py-1.5 odd:bg-panel-2">
      <dt className="text-sm text-muted sm:text-base">{label}</dt>
      <dd className={`num text-right text-sm font-medium sm:text-base ${tone ?? ''}`}>{value}</dd>
    </div>
  );
}

function brokerHost(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export function DiagnosticsView() {
  const { live, cfg, link, frozen, nowMs } = useLive();
  const { stats } = live;
  const iv = intervalStats(stats);
  const raw = useMemo(() => (live.lastRaw ? prettyJson(live.lastRaw.text) : null), [live.lastRaw]);
  const codes = Object.entries(stats.invalidByCode).map(([c, n]) => `${c} ${n}`).join(', ');
  const lastAgeS = live.lastRaw && nowMs !== null ? (nowMs - live.lastRaw.atMs) / 1000 : null;

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      <Panel title="Koneksi" id="diag" className="lg:col-span-6" bodyClassName="p-2">
        <dl className="border border-line">
          <Row label="Sumber live" value={cfg.demo ? 'Generator demo' : brokerHost(cfg.mqttUrl)} />
          <Row label="Topik" value={cfg.demo ? '-' : cfg.topic} />
          <Row label="Status broker" value={BROKER_TEXT[live.broker]} tone={live.broker === 'connected' ? 'text-ok' : 'text-crit'} />
          <Row label="Status data" value={link.label} tone={link.state === 'online' ? 'text-ok' : link.state === 'frozen' ? 'text-warn' : 'text-crit'} />
          <Row label="Pesan terakhir" value={link.ageS === null ? 'belum ada' : formatAge(link.ageS)} />
          <Row label="Timestamp data terakhir" value={live.latest ? `${live.latest.ts_wib} WIB` : '-'} />
          <Row label="Data beku" value={frozen ? 'ya, nilai tidak berubah' : 'tidak'} tone={frozen ? 'text-warn' : ''} />
        </dl>
        {frozen ? (
          <p className="mt-2 border border-warn bg-panel-2 p-2 text-sm">
            Data tidak berubah selama 2 menit atau lebih meski pesan terus datang. Gateway kemungkinan macet. Nilai tetap ditampilkan dengan tanda.
          </p>
        ) : null}
      </Panel>

      <Panel title="Statistik pesan" id="diag-stats" className="lg:col-span-6" bodyClassName="p-2">
        <dl className="border border-line">
          <Row label="Pesan diterima" value={String(stats.received)} />
          <Row label="Valid dan baru" value={String(stats.accepted)} />
          <Row label="Duplikat (timestamp sama)" value={String(stats.duplicate)} />
          <Row label="Terlambat (urutan terbalik)" value={String(stats.outOfOrder)} />
          <Row label="Invalid, diabaikan" value={String(stats.invalid)} tone={stats.invalid > 0 ? 'text-warn' : ''} />
          <Row label="Rincian invalid" value={codes || '-'} />
          <Row label="Alasan invalid terakhir" value={stats.lastInvalid ? `${stats.lastInvalid.code}: ${stats.lastInvalid.message}` : '-'} />
          <Row label="Interval rata-rata" value={iv.avgS === null ? '-' : `${formatNumber(iv.avgS, 1)} detik`} />
          <Row label="Interval terpanjang" value={iv.maxS === null ? '-' : `${formatNumber(iv.maxS, 1)} detik`} />
        </dl>
      </Panel>

      <Panel
        title="Payload mentah terakhir"
        id="diag-raw"
        className="lg:col-span-12"
        right={live.lastRaw ? <span className="text-xs text-muted">{lastAgeS === null ? '' : formatAge(lastAgeS)}{live.lastRaw.truncated ? ', dipotong' : ''}</span> : <Cell tone="idle">Kosong</Cell>}
      >
        {raw === null ? (
          <p className="text-sm text-muted">Belum ada pesan diterima.</p>
        ) : (
          <pre className="num max-h-96 overflow-auto border border-line bg-panel-2 p-3 text-xs sm:text-sm" tabIndex={0}>
            {raw}
          </pre>
        )}
        {live.latest ? <p className="mt-2 text-xs text-muted">Data terakhir yang valid: {formatDateTime(live.latest.ts)}</p> : null}
      </Panel>
    </div>
  );
}
