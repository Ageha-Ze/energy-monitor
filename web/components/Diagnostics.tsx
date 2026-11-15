import type { DataSource } from '@/lib/api';
import type { Status, Telemetry } from '@/lib/contract';
import { formatRuntime } from '@/lib/format';
import type { LiveStats } from '@/lib/live';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-2 py-1.5 odd:bg-panel-2">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="num truncate text-right text-sm font-medium">{value}</dd>
    </div>
  );
}

function brokerHost(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return url;
  }
}

export function Diagnostics({
  t,
  status,
  stats,
  mqttUrl,
  demo,
  historySource,
}: {
  t: Telemetry | null;
  status: Status | null;
  stats: LiveStats;
  mqttUrl: string;
  demo: boolean;
  historySource: DataSource | null;
}) {
  return (
    <dl className="border border-line">
      <Row label="Sumber live" value={demo ? 'Generator demo' : brokerHost(mqttUrl)} />
      <Row label="Sumber riwayat" value={historySource === null ? '-' : historySource === 'demo' ? 'Data demo' : 'Apps Script'} />
      <Row label="Status retained" value={status === null ? '-' : status.state === 'online' ? 'online' : 'offline (LWT)'} />
      <Row label="Firmware" value={status?.state === 'online' ? status.fw_version : '-'} />
      <Row label="Boot ID" value={t?.boot_id ?? status?.boot_id ?? '-'} />
      <Row label="Urutan telemetry" value={t ? String(t.seq) : '-'} />
      <Row label="Uptime" value={t ? formatRuntime(t.uptime_s / 60) : '-'} />
      <Row label="Sinyal WiFi" value={t ? `${t.rssi} dBm` : '-'} />
      <Row label="Pesan diterima" value={String(stats.received)} />
      <Row label="Ditolak validasi" value={String(stats.rejected)} />
      <Row label="Duplikat, terlambat" value={`${stats.duplicate}, ${stats.outOfOrder}`} />
      <Row label="Dibuang, ts masa depan" value={String(stats.future)} />
      <Row label="Diabaikan, perangkat lain atau LWT lama" value={String(stats.ignored)} />
    </dl>
  );
}
