import { describe, expect, it } from 'vitest';
import normal from 'energy-monitor-contract/fixtures/valid/telemetry.utility-normal.json';
import type { Telemetry } from '@/lib/contract';
import { buildSparkline, sparkScale, sparkWindow } from '@/lib/sparkline';

const tel = (ts: number, p: number): Telemetry => ({ ...(normal as Telemetry), ts, load_p: p });

describe('sparkWindow', () => {
  it('keeps only the last window measured from the newest ts', () => {
    const buf = [tel(0, 1), tel(100, 2), tel(250, 3), tel(400, 4)];
    expect(sparkWindow(buf, (t) => t.load_p, 300)).toEqual([
      { t: 100, v: 2 },
      { t: 250, v: 3 },
      { t: 400, v: 4 },
    ]);
  });

  it('skips non-finite values and handles an empty buffer', () => {
    expect(sparkWindow([], (t) => t.load_p)).toEqual([]);
    const buf = [tel(0, Number.NaN), tel(2, 5)];
    expect(sparkWindow(buf, (t) => t.load_p)).toEqual([{ t: 2, v: 5 }]);
    expect(sparkWindow(buf, () => null)).toEqual([]);
  });
});

describe('sparkScale', () => {
  it('uses min and max when the spread is large enough', () => {
    expect(sparkScale([3, 10, 7], 1)).toEqual({ lo: 3, hi: 10 });
  });

  it('widens a flat series around its middle', () => {
    expect(sparkScale([12, 12, 12], 2)).toEqual({ lo: 11, hi: 13 });
  });

  it('stays finite with zero span and empty input', () => {
    const s = sparkScale([0, 0], 0);
    expect(s.hi).toBeGreaterThan(s.lo);
    expect(sparkScale([], 1)).toEqual({ lo: 0, hi: 1 });
  });
});

describe('buildSparkline', () => {
  const box = { width: 72, height: 20, pad: 2 };

  it('returns null with fewer than 2 points', () => {
    expect(buildSparkline([], box)).toBeNull();
    expect(buildSparkline([{ t: 0, v: 1 }], box)).toBeNull();
  });

  it('maps time to x and value to y inside the padded box', () => {
    const g = buildSparkline(
      [
        { t: 0, v: 0 },
        { t: 5, v: 10 },
        { t: 10, v: 5 },
      ],
      box,
    )!;
    // lowest value at the bottom (y = 18), highest at the top (y = 2)
    expect(g.line).toBe('M2 18 L36 2 L70 10');
    expect(g.area).toBe('M2 18 L36 2 L70 10 L70 18 L2 18 Z');
    expect(g.end).toEqual({ x: 70, y: 10 });
    expect(g.min).toBe(0);
    expect(g.max).toBe(10);
  });

  it('draws a flat series in the vertical middle', () => {
    const g = buildSparkline(
      [
        { t: 0, v: 12 },
        { t: 2, v: 12 },
      ],
      box,
      0.5,
    )!;
    expect(g.line).toBe('M2 10 L70 10');
    expect(g.scale).toEqual({ lo: 11.75, hi: 12.25 });
  });

  it('handles negative values (battery discharging)', () => {
    const g = buildSparkline(
      [
        { t: 0, v: -20 },
        { t: 4, v: -10 },
      ],
      box,
    )!;
    expect(g.line).toBe('M2 18 L70 2');
  });

  it('spreads points evenly when they share one ts', () => {
    const g = buildSparkline(
      [
        { t: 7, v: 0 },
        { t: 7, v: 4 },
      ],
      box,
    )!;
    expect(g.line).toBe('M2 18 L70 2');
    expect(g.line).not.toContain('NaN');
  });
});
