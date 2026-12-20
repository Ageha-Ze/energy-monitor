// Formatting for the history pages. All times are WIB (UTC+7, no DST). Independent of the live-page helpers.
import { WIB_OFFSET_S } from 'energy-monitor-contract/core';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const p2 = (n: number) => String(n).padStart(2, '0');

function parts(ts: number) {
  const d = new Date((ts + WIB_OFFSET_S) * 1000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
}

/** "20 Des 2026 15:54:00" */
export function formatWibFull(ts: number): string {
  const t = parts(ts);
  return `${t.d} ${MONTHS[t.mo]} ${t.y} ${p2(t.h)}:${p2(t.mi)}:${p2(t.s)}`;
}

/** "20 Des 15:54" */
export function formatWibShort(ts: number): string {
  const t = parts(ts);
  return `${t.d} ${MONTHS[t.mo]} ${p2(t.h)}:${p2(t.mi)}`;
}

export function formatWibClock(ts: number): string {
  const t = parts(ts);
  return `${p2(t.h)}:${p2(t.mi)}`;
}

/** Axis tick: clock only for spans up to 36 hours, otherwise day and clock. */
export function axisFormatter(spanS: number): (ts: number) => string {
  return spanS <= 36 * 3600 ? formatWibClock : formatWibShort;
}

/** Number with a decimal comma; "-" for null. */
export function fmtNum(v: number | null | undefined, decimals = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return v.toLocaleString('id-ID', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** "2 jam 5 menit", "45 detik" */
export function formatSpan(s: number): string {
  const r = Math.round(s);
  if (r < 60) return `${r} detik`;
  const m = Math.floor(r / 60);
  if (m < 60) return `${m} menit`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 48) return rm ? `${h} jam ${rm} menit` : `${h} jam`;
  return `${Math.floor(h / 24)} hari ${h % 24} jam`;
}

const RES_LABEL: Record<string, string> = {
  raw: 'data mentah tiap 5 detik',
  '1m': 'rata-rata per 1 menit',
  '5m': 'rata-rata per 5 menit',
  '15m': 'rata-rata per 15 menit',
  '1h': 'rata-rata per 1 jam',
};
export function resolutionLabel(res: string): string {
  return RES_LABEL[res] ?? res;
}
