// Pure chart-series logic for the history pages: normalize raw and bucketed rows into one shape,
// break lines at data gaps, build status timelines (effective fan, MCB), and find frozen spans.
import { DOWNSAMPLE_BUCKET_S, FROZEN_MIN_SPAN_S, STALE_AFTER_S, isSensorBad } from 'energy-monitor-contract/core';
import { computePue } from './pue';
import type { Bit, RangeData, Reading, Reading1m } from 'energy-monitor-contract';

export type RoomNo = 1 | 2 | 3;
export const ROOM_NUMBERS: readonly RoomNo[] = [1, 2, 3];
const RAW_INTERVAL_S = 5;

export interface ChartRow {
  ts: number;
  t1: number | null;
  t2: number | null;
  t3: number | null;
  /** [min, max] within the bucket; null for raw rows or when unavailable. */
  t1Band: [number, number] | null;
  t2Band: [number, number] | null;
  t3Band: [number, number] | null;
  h1: number | null;
  h2: number | null;
  h3: number | null;
  /** PZEM voltage, current, frequency. */
  v: number | null;
  i: number | null;
  f: number | null;
  /** PLN meter (Panel LVMDP). */
  pm_v: number | null;
  pm_i: number | null;
  pm_f: number | null;
  p: number | null;
  e_wh: number | null;
  /** Effective fan state per room: 1 only if relay is on and MCB is connected. */
  fan1: Bit | null;
  fan2: Bit | null;
  fan3: Bit | null;
  /** 1 connected, 0 tripped (a trip at any time inside a bucket counts as 0). */
  mcb: Bit | null;
  pf: number | null;
  /** Derived, see lib/pue.ts. */
  pue: number | null;
}

export interface SeriesData {
  rows: ChartRow[];
  /** Bucket size in seconds, 0 for raw. */
  bucketS: number;
  hasBand: boolean;
}

function band(lo: number | null, hi: number | null): [number, number] | null {
  return lo !== null && hi !== null ? [lo, hi] : null;
}

/** Blanks unreadable sensors (sent as 0) and adds PUE. */
function finish(row: Omit<ChartRow, 'pue'>): ChartRow {
  const out: ChartRow = { ...row, pue: computePue(row)?.pue ?? null };
  for (const n of ROOM_NUMBERS) {
    const b = out[`t${n}Band`];
    if (b && isSensorBad(b[0])) out[`t${n}Band`] = null;
    if (isSensorBad(out[`t${n}`])) {
      out[`t${n}`] = null;
      out[`h${n}`] = null;
    }
  }
  return out;
}

function fromReading(r: Reading): ChartRow {
  return finish({
    ts: r.ts,
    t1: r.t1, t2: r.t2, t3: r.t3,
    t1Band: null, t2Band: null, t3Band: null,
    h1: r.h1, h2: r.h2, h3: r.h3,
    v: r.v, i: r.i, f: r.f, p: r.p, e_wh: r.e_wh, pf: r.pf,
    // `?? null`: an Apps Script deployment older than contract 2.1 omits the PLN fields.
    pm_v: r.pm_v ?? null, pm_i: r.pm_i ?? null, pm_f: r.pm_f ?? null,
    fan1: r.fan1, fan2: r.fan2, fan3: r.fan3,
    mcb: r.mcb,
  });
}

function fromReading1m(r: Reading1m): ChartRow {
  return finish({
    ts: r.ts,
    t1: r.t1_avg, t2: r.t2_avg, t3: r.t3_avg,
    t1Band: band(r.t1_min, r.t1_max), t2Band: band(r.t2_min, r.t2_max), t3Band: band(r.t3_min, r.t3_max),
    h1: r.h1_avg, h2: r.h2_avg, h3: r.h3_avg,
    v: r.v_avg, i: r.i_avg, f: r.f_avg, p: r.p_avg, e_wh: r.e_wh_last, pf: r.pf_avg,
    pm_v: r.pm_v_avg ?? null, pm_i: r.pm_i_avg ?? null, pm_f: r.pm_f_avg ?? null,
    fan1: r.fan1_last, fan2: r.fan2_last, fan3: r.fan3_last,
    // mcb_min is 0 when the MCB tripped at any moment of the minute.
    mcb: r.mcb_min === 0 ? 0 : r.mcb_last,
  });
}

function emptyRow(ts: number): ChartRow {
  return {
    ts,
    t1: null, t2: null, t3: null, t1Band: null, t2Band: null, t3Band: null,
    h1: null, h2: null, h3: null, v: null, i: null, f: null, pm_v: null, pm_i: null, pm_f: null, p: null, e_wh: null, pf: null, pue: null,
    fan1: null, fan2: null, fan3: null, mcb: null,
  };
}

/** Largest ts difference still treated as continuous data. */
export function gapLimitS(bucketS: number): number {
  return bucketS > 0 ? bucketS * 1.5 : STALE_AFTER_S;
}

/** Inserts an all-null row after every point followed by a gap so chart lines break instead of bridging. */
export function insertGaps(rows: readonly ChartRow[], bucketS: number): ChartRow[] {
  const limit = gapLimitS(bucketS);
  const step = bucketS > 0 ? bucketS : RAW_INTERVAL_S;
  const out: ChartRow[] = [];
  for (let k = 0; k < rows.length; k++) {
    if (k > 0 && rows[k].ts - rows[k - 1].ts > limit) out.push(emptyRow(rows[k - 1].ts + step));
    out.push(rows[k]);
  }
  return out;
}

/** Turns an API range result (raw or bucketed) into chart rows, sorted and deduplicated by ts. */
export function normalizeRange(data: RangeData): SeriesData {
  const bucketS = DOWNSAMPLE_BUCKET_S[data.resolution] ?? 0;
  const rows: ChartRow[] =
    data.resolution === 'raw'
      ? (data.rows as Reading[]).map(fromReading)
      : (data.rows as Reading1m[]).map(fromReading1m);
  rows.sort((a, b) => a.ts - b.ts);
  const unique = rows.filter((r, k) => k === 0 || r.ts !== rows[k - 1].ts);
  const hasBand = unique.some((r) => r.t1Band || r.t2Band || r.t3Band);
  return { rows: unique, bucketS, hasBand };
}

/** Keys whose series has no value at all in the range. */
export function emptyKeys<K extends keyof ChartRow>(rows: readonly ChartRow[], keys: readonly K[]): K[] {
  return keys.filter((k) => rows.every((r) => r[k] === null));
}

// ---------- Status timelines ----------

export type TimelineState = 'on' | 'off' | 'nodata';
export interface TimelineSegment {
  from: number;
  to: number;
  state: TimelineState;
}

export type TimelineKey = 'fan1' | 'fan2' | 'fan3' | 'mcb';

const toState = (v: Bit | null): TimelineState => (v === 1 ? 'on' : v === 0 ? 'off' : 'nodata');

/**
 * Segments covering [from, to): each row holds its state until the next row (or one interval when the
 * next row is after a gap), no data in between, equal neighbours merged, clipped to the window.
 */
export function buildTimeline(
  rows: readonly ChartRow[],
  key: TimelineKey,
  bucketS: number,
  from: number,
  to: number,
): TimelineSegment[] {
  const limit = gapLimitS(bucketS);
  const step = bucketS > 0 ? bucketS : RAW_INTERVAL_S;
  const raw: TimelineSegment[] = [];
  const push = (a: number, b: number, state: TimelineState) => {
    const s = Math.max(a, from);
    const e = Math.min(b, to);
    if (e <= s) return;
    const last = raw[raw.length - 1];
    if (last && last.state === state && last.to === s) last.to = e;
    else raw.push({ from: s, to: e, state });
  };

  let cursor = from;
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k];
    const next = rows[k + 1];
    if (r.ts >= to) break;
    const holdUntil = next && next.ts - r.ts <= limit ? next.ts : r.ts + step;
    if (holdUntil <= from) continue;
    const start = Math.max(r.ts, from);
    if (start > cursor) push(cursor, start, 'nodata');
    push(start, holdUntil, toState(r[key]));
    cursor = Math.max(cursor, holdUntil);
  }
  if (cursor < to) push(cursor, to, 'nodata');
  return raw;
}

/** Total seconds spent in a state, handy for summaries and tests. */
export function timelineSeconds(segments: readonly TimelineSegment[], state: TimelineState): number {
  return segments.reduce((sum, s) => (s.state === state ? sum + (s.to - s.from) : sum), 0);
}

// ---------- Frozen data ----------

export interface FrozenSpan {
  from: number;
  to: number;
}

const FROZEN_KEYS = ['v', 'i', 'f', 'pm_v', 'pm_i', 'p', 'e_wh', 'pf', 't1', 't2', 't3', 'h1', 'h2', 'h3'] as const;

function sameMeasurements(a: ChartRow, b: ChartRow): boolean {
  return FROZEN_KEYS.every((k) => a[k] === b[k]);
}
const hasMeasurement = (r: ChartRow) => FROZEN_KEYS.some((k) => r[k] !== null);

/** Runs of continuous rows with identical measurements lasting at least minSpanS (same idea as contract isFrozen). */
export function frozenSpans(rows: readonly ChartRow[], bucketS: number, minSpanS = FROZEN_MIN_SPAN_S): FrozenSpan[] {
  const limit = gapLimitS(bucketS);
  const step = bucketS > 0 ? bucketS : 0;
  const out: FrozenSpan[] = [];
  let start = 0;
  const flush = (end: number) => {
    const first = rows[start];
    const last = rows[end];
    if (hasMeasurement(first) && last.ts - first.ts >= minSpanS) out.push({ from: first.ts, to: last.ts + step });
  };
  for (let k = 1; k <= rows.length; k++) {
    const breaks = k === rows.length || rows[k].ts - rows[k - 1].ts > limit || !sameMeasurements(rows[start], rows[k]);
    if (breaks) {
      if (rows.length > 0) flush(k - 1);
      start = k;
    }
  }
  return out;
}

// ---------- Summary ----------

/**
 * Energy used in the window in Wh: sum of positive steps of the cumulative counter.
 * A drop means the meter was reset, so the new value counts as energy since the reset.
 */
export function energyUsedWh(rows: readonly ChartRow[]): number | null {
  let prev: number | null = null;
  let total = 0;
  let seen = false;
  for (const r of rows) {
    if (r.e_wh === null) continue;
    if (prev !== null) total += r.e_wh >= prev ? r.e_wh - prev : r.e_wh;
    prev = r.e_wh;
    seen = true;
  }
  return seen ? total : null;
}

export interface Stat {
  min: number | null;
  max: number | null;
  avg: number | null;
}

export function statOf(rows: readonly ChartRow[], pick: (r: ChartRow) => number | null): Stat {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let n = 0;
  for (const r of rows) {
    const v = pick(r);
    if (v === null) continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
    sum += v;
    n++;
  }
  return n === 0 ? { min: null, max: null, avg: null } : { min, max, avg: sum / n };
}

/** Temperature extremes of a room, using the bucket min/max band when present. */
export function roomTempStat(rows: readonly ChartRow[], room: RoomNo): Stat {
  const avg = statOf(rows, (r) => r[`t${room}`]);
  const bandKey = `t${room}Band` as const;
  let min = avg.min;
  let max = avg.max;
  for (const r of rows) {
    const b = r[bandKey];
    if (!b) continue;
    min = min === null ? b[0] : Math.min(min, b[0]);
    max = max === null ? b[1] : Math.max(max, b[1]);
  }
  return { min, max, avg: avg.avg };
}
