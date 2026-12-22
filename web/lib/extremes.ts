// Lowest and highest point of a plotted series, used to mark them on the trend charts.
export interface ExtremePoint {
  ts: number;
  v: number;
}

export interface Extremes {
  min: ExtremePoint;
  max: ExtremePoint;
  /** True when min equals max (a flat line): no marker is worth drawing. */
  flat: boolean;
}

/** Min and max of `get(row)` over rows with a finite value; null gaps are ignored. First occurrence wins on ties. */
export function findExtremes<T extends { ts: number }>(rows: readonly T[], get: (row: T) => number | null | undefined): Extremes | null {
  let min: ExtremePoint | null = null;
  let max: ExtremePoint | null = null;
  for (const r of rows) {
    const v = get(r);
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (min === null || v < min.v) min = { ts: r.ts, v };
    if (max === null || v > max.v) max = { ts: r.ts, v };
  }
  if (min === null || max === null) return null;
  return { min, max, flat: min.v === max.v };
}
