// CSV builder following the export_csv format in docs/data-contract.md.
// Used for demo mode only; real exports come from Apps Script unchanged.
import { sanitizeCell } from 'energy-monitor-contract/core';
import type { RangePoint, StoredEvent } from './contract';

export const READINGS_COLUMNS = [
  'ts', 'time_utc', 'time_wib', 'device_id', 'n',
  'utility_v', 'utility_i', 'utility_p', 'battery_v', 'battery_i', 'battery_p',
  'load_p', 'active_source', 'load_level', 'soc_pct', 'energy_wh_remaining', 'runtime_min_est',
  'alarm_utility_down', 'alarm_battery_low', 'alarm_battery_critical', 'rssi',
] as const;

export const EVENTS_COLUMNS = [
  'ts', 'time_utc', 'time_wib', 'device_id', 'boot_id', 'seq', 'type', 'severity', 'detail',
  'utility_v', 'battery_v', 'battery_i', 'load_p', 'soc_pct', 'active_source',
] as const;

type Cell = string | number | boolean | null;

/** RFC 4180 cell: formula guard for text, quotes when needed, null as empty. */
export function csvCell(value: Cell): string {
  if (value === null) return '';
  if (typeof value !== 'string') return String(value);
  const safe = String(sanitizeCell(value));
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function csvLines(header: readonly string[], rows: readonly Cell[][]): string {
  return [header.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export function timeUtc(ts: number): string {
  return new Date(ts * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** YYYY-MM-DD HH:MM:SS in Asia/Jakarta (UTC+7, no DST). */
export function timeWib(ts: number): string {
  return new Date((ts + 7 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

export function readingsCsv(deviceId: string, points: readonly RangePoint[]): string {
  const rows: Cell[][] = points.map((p) => [
    p.ts, timeUtc(p.ts), timeWib(p.ts), deviceId, p.n,
    p.utility.v, p.utility.i, p.utility.p, p.battery.v, p.battery.i, p.battery.p,
    p.load_p, p.active_source, p.load_level, p.soc_pct, p.energy_wh_remaining, p.runtime_min_est,
    p.alarms.utility_down, p.alarms.battery_low, p.alarms.battery_critical, p.rssi,
  ]);
  return csvLines(READINGS_COLUMNS, rows);
}

/** Events in ascending ts order, as required by the contract. */
export function eventsCsv(events: readonly StoredEvent[]): string {
  const sorted = [...events].sort((a, b) => a.ts - b.ts || a.seq - b.seq);
  const rows: Cell[][] = sorted.map((e) => [
    e.ts, timeUtc(e.ts), timeWib(e.ts), e.device_id, e.boot_id, e.seq, e.type, e.severity, e.detail,
    e.snapshot.utility_v, e.snapshot.battery_v, e.snapshot.battery_i, e.snapshot.load_p, e.snapshot.soc_pct,
    e.snapshot.active_source,
  ]);
  return csvLines(EVENTS_COLUMNS, rows);
}

function compactUtc(ts: number): string {
  return timeUtc(ts).replace(/[-:]/g, '').replace(/\d{2}Z$/, 'Z');
}

/** energy-readings-em-proto-01-20261115T0000Z-20261116T0000Z.csv */
export function exportFilename(kind: 'readings' | 'events', deviceId: string, from: number, to: number): string {
  return `energy-${kind}-${deviceId}-${compactUtc(from)}-${compactUtc(to)}.csv`;
}

/** Keeps only filename-safe characters for Content-Disposition. */
export function safeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return cleaned.endsWith('.csv') ? cleaned : `${cleaned || 'export'}.csv`;
}
