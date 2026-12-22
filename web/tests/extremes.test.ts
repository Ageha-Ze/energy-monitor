import { describe, expect, it } from 'vitest';
import { findExtremes } from '@/lib/extremes';

const r = (ts: number, v: number | null) => ({ ts, v });
const get = (x: { v: number | null }) => x.v;

describe('findExtremes', () => {
  it('finds the lowest and highest point with their timestamps', () => {
    const e = findExtremes([r(0, 31), r(5, 37.1), r(10, 30.2), r(15, 33)], get);
    expect(e).toEqual({ min: { ts: 10, v: 30.2 }, max: { ts: 5, v: 37.1 }, flat: false });
  });

  it('ignores null gaps and non-finite values', () => {
    const e = findExtremes([r(0, null), r(5, Number.NaN), r(10, 4), r(15, null), r(20, 9)], get);
    expect(e?.min).toEqual({ ts: 10, v: 4 });
    expect(e?.max).toEqual({ ts: 20, v: 9 });
  });

  it('returns null when there is no value', () => {
    expect(findExtremes([], get)).toBeNull();
    expect(findExtremes([r(0, null)], get)).toBeNull();
  });

  it('flags a flat line and keeps the first occurrence on ties', () => {
    const e = findExtremes([r(0, 5), r(5, 5)], get);
    expect(e?.flat).toBe(true);
    expect(e?.min.ts).toBe(0);
    expect(findExtremes([r(0, 5), r(5, 9), r(10, 9)], get)?.max.ts).toBe(5);
  });

  it('treats a single point as flat', () => {
    expect(findExtremes([r(0, 7)], get)?.flat).toBe(true);
  });
});
