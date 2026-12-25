// Pure row mapping for the Historical Table page. Newest first, display strings with decimal comma.
import { HOT_ON_C } from '@/lib/contract';
import { fmtNum } from '@/lib/history-format';
import type { ChartRow } from '@/lib/series';

export const PAGE_SIZE = 50;
export const CB_CLOSED_LABEL = 'Terhubung';
export const CB_OPEN_LABEL = 'Terputus';

const p2 = (n: number) => String(n).padStart(2, '0');

/** "2026-12-20 15:54:00" in WIB (UTC+7, no DST). */
export function formatWibStamp(ts: number): string {
  const d = new Date((ts + 7 * 3600) * 1000);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}

export interface FanCell {
  text: 'Menyala' | 'Mati' | '-';
  on: boolean | null;
}

export interface TableRow {
  ts: number;
  time: string;
  plnV: string;
  plnI: string;
  v: string;
  i: string;
  p: string;
  e: string;
  f: string;
  pf: string;
  temps: [string, string, string];
  hot: [boolean, boolean, boolean];
  hums: [string, string, string];
  fans: [FanCell, FanCell, FanCell];
  mcb: { text: string; open: boolean | null };
}

function fan(v: number | null): FanCell {
  if (v === null) return { text: '-', on: null };
  return v === 1 ? { text: 'Menyala', on: true } : { text: 'Mati', on: false };
}

/** Same trigger as the live alarm: fan running or temperature at or above HOT_ON_C. */
function isHot(t: number | null, fanOn: number | null): boolean {
  return fanOn === 1 || (t !== null && t >= HOT_ON_C);
}

export function toTableRow(r: ChartRow): TableRow {
  const t = [r.t1, r.t2, r.t3] as const;
  const h = [r.h1, r.h2, r.h3] as const;
  return {
    ts: r.ts,
    time: formatWibStamp(r.ts),
    plnV: fmtNum(r.pm_v, 1),
    plnI: fmtNum(r.pm_i, 2),
    v: fmtNum(r.v, 1),
    i: fmtNum(r.i, 2),
    p: fmtNum(r.p, 0),
    e: fmtNum(r.e_wh, 0),
    f: fmtNum(r.f, 1),
    pf: fmtNum(r.pf, 2),
    temps: [fmtNum(t[0]), fmtNum(t[1]), fmtNum(t[2])],
    hot: [isHot(t[0], r.fan1), isHot(t[1], r.fan2), isHot(t[2], r.fan3)],
    hums: [fmtNum(h[0]), fmtNum(h[1]), fmtNum(h[2])],
    // ChartRow fans are already effective (relay on AND MCB closed).
    fans: [fan(r.fan1), fan(r.fan2), fan(r.fan3)],
    mcb: r.mcb === null ? { text: '-', open: null } : r.mcb === 1 ? { text: CB_CLOSED_LABEL, open: false } : { text: CB_OPEN_LABEL, open: true },
  };
}

/** Newest first. Does not mutate the input. */
export function newestFirst(rows: readonly ChartRow[]): ChartRow[] {
  return [...rows].sort((a, b) => b.ts - a.ts);
}

export function pageCount(total: number, size = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

/** 1-based page, clamped into range. */
export function pageSlice<T>(rows: readonly T[], page: number, size = PAGE_SIZE): { items: T[]; page: number; pages: number } {
  const pages = pageCount(rows.length, size);
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return { items: rows.slice((p - 1) * size, p * size), page: p, pages };
}

const RAW_RETENTION_S = 7 * 86400;
const RAW_STEP_S = 5;
const MAX_ROWS = 20_000; // MAX_RANGE_ROWS of the contract

/**
 * Finest resolution the Sheet can serve for a window: raw `readings` while the window is within raw
 * retention and fits the row cap, else 1-minute aggregates, else coarser ones.
 */
export function tableResolution(from: number, to: number, nowS: number): 'raw' | '1m' | '5m' | '15m' | '1h' {
  const span = to - from;
  if (from >= nowS - RAW_RETENTION_S && span / RAW_STEP_S <= MAX_ROWS) return 'raw';
  for (const [res, bucket] of [['1m', 60], ['5m', 300], ['15m', 900]] as const) {
    if (span / bucket <= MAX_ROWS) return res;
  }
  return '1h';
}
