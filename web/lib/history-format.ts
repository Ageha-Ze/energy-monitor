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

/** Decimals needed to show multiples of `step` without duplicates (0.5 -> 1, 0.05 -> 2, 2 -> 0). */
export function tickDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  return Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
}

/** Round, evenly spaced tick values covering [lo, hi], with the decimals their labels need. */
export function niceTicks(lo: number, hi: number, target = 5): { ticks: number[]; decimals: number; step: number } {
  let a = Math.min(lo, hi);
  let b = Math.max(lo, hi);
  if (b - a < 1e-9) {
    const pad = Math.max(Math.abs(a) * 0.01, 1);
    a -= pad;
    b += pad;
  }
  const raw = (b - a) / Math.max(1, target - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const decimals = tickDecimals(step);
  const first = Math.floor(a / step + 1e-9);
  const last = Math.ceil(b / step - 1e-9);
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) ticks.push(Number((i * step).toFixed(decimals)));
  return { ticks, decimals, step };
}

/** Pixel width of a Y axis so the longest formatted label (12px tick font) is not clipped. */
export function yAxisWidth(labels: string[], charPx = 7.6, padPx = 14, minPx = 36): number {
  const longest = labels.reduce((m, l) => Math.max(m, l.length), 0);
  return Math.max(minPx, Math.ceil(longest * charPx + padPx));
}
