// Pure chart-series logic: convert telemetry and range points, merge history with live buffer, mark gaps.
import type { RangePoint, Telemetry } from './contract';

export const TELEMETRY_INTERVAL_S = 2;

export interface ChartPoint {
  ts: number;
  utility_v: number | null;
  utility_i: number | null;
  utility_p: number | null;
  battery_v: number | null;
  battery_i: number | null;
  battery_p: number | null;
  load_p: number | null;
  soc_pct: number | null;
}

export function fromTelemetry(t: Telemetry): ChartPoint {
  return {
    ts: t.ts,
    utility_v: t.utility.v,
    utility_i: t.utility.i,
    utility_p: t.utility.p,
    battery_v: t.battery.v,
    battery_i: t.battery.i,
    battery_p: t.battery.p,
    load_p: t.load_p,
    soc_pct: t.soc_pct,
  };
}

export function fromRangePoint(p: RangePoint): ChartPoint {
  return {
    ts: p.ts,
    utility_v: p.utility.v,
    utility_i: p.utility.i,
    utility_p: p.utility.p,
    battery_v: p.battery.v,
    battery_i: p.battery.i,
    battery_p: p.battery.p,
    load_p: p.load_p,
    soc_pct: p.soc_pct,
  };
}

function gapPoint(ts: number): ChartPoint {
  return {
    ts,
    utility_v: null,
    utility_i: null,
    utility_p: null,
    battery_v: null,
    battery_i: null,
    battery_p: null,
    load_p: null,
    soc_pct: null,
  };
}

export interface MergeInput {
  history: readonly RangePoint[];
  /** Bucket size of history (0 for raw). */
  bucketS: number;
  live: readonly Telemetry[];
  /** Visible window [from, to), epoch seconds. */
  from: number;
  to: number;
}

/**
 * History is authoritative up to the end of its last bucket; live samples fill in after that.
 * Live samples are bucket-averaged to the history resolution so the line stays consistent.
 */
export function mergeSeries({ history, bucketS, live, from, to }: MergeInput): ChartPoint[] {
  const hist = history.filter((p) => p.ts >= from && p.ts < to).map(fromRangePoint);
  const lastHistTs = hist.length > 0 ? hist[hist.length - 1].ts : -Infinity;
  // A bucket labelled ts covers [ts, ts + bucketS). Raw history covers up to its own ts.
  const cutoff = bucketS > 0 ? lastHistTs + bucketS : lastHistTs + 1;
  const liveInRange = live.filter((t) => t.ts >= from && t.ts < to && t.ts >= cutoff).map(fromTelemetry);
  const tail = bucketS > 0 ? bucketize(liveInRange, bucketS) : liveInRange;

  const merged = [...hist, ...tail].sort((a, b) => a.ts - b.ts);
  // Drop duplicate timestamps, keep the first (history wins).
  const out: ChartPoint[] = [];
  for (const p of merged) {
    if (out.length > 0 && out[out.length - 1].ts === p.ts) continue;
    out.push(p);
  }
  return insertGaps(out, Math.max(bucketS, TELEMETRY_INTERVAL_S));
}

const NUMERIC_KEYS = [
  'utility_v',
  'utility_i',
  'utility_p',
  'battery_v',
  'battery_i',
  'battery_p',
  'load_p',
  'soc_pct',
] as const;

/** Averages points into buckets starting at floor(ts / bucketS) * bucketS. Input order does not matter. */
export function bucketize(points: readonly ChartPoint[], bucketS: number): ChartPoint[] {
  if (bucketS <= 0) return [...points].sort((a, b) => a.ts - b.ts);
  const groups = new Map<number, ChartPoint[]>();
  for (const p of points) {
    const b = Math.floor(p.ts / bucketS) * bucketS;
    const g = groups.get(b);
    if (g) g.push(p);
    else groups.set(b, [p]);
  }
  const out: ChartPoint[] = [];
  for (const [ts, group] of groups) {
    const point = gapPoint(ts);
    for (const key of NUMERIC_KEYS) {
      let sum = 0;
      let n = 0;
      for (const p of group) {
        const v = p[key];
        if (v !== null) {
          sum += v;
          n++;
        }
      }
      point[key] = n > 0 ? sum / n : null;
    }
    out.push(point);
  }
  return out.sort((a, b) => a.ts - b.ts);
}

/**
 * Inserts a null point inside every gap longer than 3 intervals so the chart line breaks
 * instead of drawing a misleading straight segment over missing data.
 */
export function insertGaps(points: readonly ChartPoint[], intervalS: number): ChartPoint[] {
  const limit = intervalS * 3;
  const out: ChartPoint[] = [];
  for (let k = 0; k < points.length; k++) {
    if (k > 0 && points[k].ts - points[k - 1].ts > limit) {
      out.push(gapPoint(points[k - 1].ts + intervalS));
    }
    out.push(points[k]);
  }
  return out;
}

/**
 * Note for data outside Apps Script retention (contract 1.0.1, optional range field available_from).
 * Returns null when the field is absent or the requested window starts inside retention.
 */
export function archiveNote(availableFrom: number | undefined, from: number, fmt: (ts: number) => string): string | null {
  if (availableFrom === undefined || !Number.isFinite(availableFrom) || from >= availableFrom) return null;
  return `Data sebelum ${fmt(availableFrom)} tidak tersedia di sini karena sudah melewati masa simpan atau dipindah ke arsip.`;
}
