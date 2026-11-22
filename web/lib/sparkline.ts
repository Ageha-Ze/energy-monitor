// Pure sparkline helpers: pick a recent window from the live buffer, scale it, and build SVG paths.
import type { Telemetry } from './contract';

/** Default trend window shown in the measurement table. */
export const SPARK_WINDOW_S = 300;

export interface SparkPoint {
  /** Seconds (telemetry ts). */
  t: number;
  v: number;
}

export interface SparkScale {
  lo: number;
  hi: number;
}

export interface SparkGeometry {
  line: string;
  area: string;
  end: { x: number; y: number };
  scale: SparkScale;
  /** Smallest and largest real value in the window (before padding the scale). */
  min: number;
  max: number;
}

export interface SparkBox {
  width: number;
  height: number;
  /** Inner padding so the stroke and end dot are not clipped. */
  pad?: number;
}

/**
 * Samples from the last `windowS` seconds, measured from the newest ts in the buffer
 * (not the browser clock, so device clock skew does not empty the trend).
 * The buffer is ascending by ts; non-finite values are skipped.
 */
export function sparkWindow(
  buffer: readonly Telemetry[],
  pick: (t: Telemetry) => number | null | undefined,
  windowS = SPARK_WINDOW_S,
): SparkPoint[] {
  if (buffer.length === 0) return [];
  const from = buffer[buffer.length - 1].ts - windowS;
  const out: SparkPoint[] = [];
  for (const s of buffer) {
    if (s.ts < from) continue;
    const v = pick(s);
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ t: s.ts, v });
  }
  return out;
}

/**
 * Vertical scale from min/max. A flat or nearly flat series is widened to `minSpan`
 * around its middle so noise does not look like a big swing and the line sits centred.
 */
export function sparkScale(values: readonly number[], minSpan = 1): SparkScale {
  if (values.length === 0) return { lo: 0, hi: minSpan > 0 ? minSpan : 1 };
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = Math.max(minSpan, Number.EPSILON);
  if (hi - lo < span) {
    const mid = (lo + hi) / 2;
    return { lo: mid - span / 2, hi: mid + span / 2 };
  }
  return { lo, hi };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** SVG path data for the line and the filled area below it. Null when fewer than 2 points. */
export function buildSparkline(points: readonly SparkPoint[], box: SparkBox, minSpan = 1): SparkGeometry | null {
  if (points.length < 2) return null;
  const pad = box.pad ?? 2;
  const w = Math.max(1, box.width - pad * 2);
  const h = Math.max(1, box.height - pad * 2);
  const t0 = points[0].t;
  const tSpan = points[points.length - 1].t - t0;
  const values = points.map((p) => p.v);
  const scale = sparkScale(values, minSpan);
  const vSpan = scale.hi - scale.lo;

  // Spread evenly by index when all points share one ts (should not happen, but stay finite).
  const xs = points.map((p, i) => pad + (tSpan > 0 ? (p.t - t0) / tSpan : i / (points.length - 1)) * w);
  const ys = points.map((p) => pad + (1 - (p.v - scale.lo) / vSpan) * h);

  const line = xs.map((x, i) => `${i === 0 ? 'M' : 'L'}${r2(x)} ${r2(ys[i])}`).join(' ');
  const bottom = r2(pad + h);
  const area = `${line} L${r2(xs[xs.length - 1])} ${bottom} L${r2(xs[0])} ${bottom} Z`;

  return {
    line,
    area,
    end: { x: r2(xs[xs.length - 1]), y: r2(ys[ys.length - 1]) },
    scale,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}
