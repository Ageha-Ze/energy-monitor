import { describe, expect, it } from 'vitest';
import normal from 'energy-monitor-contract/fixtures/valid/telemetry.utility-normal.json';
import type { RangePoint, Telemetry } from '@/lib/contract';
import { bucketize, fromTelemetry, insertGaps, mergeSeries } from '@/lib/series';

const tel = (ts: number, v = 12): Telemetry => ({ ...(normal as Telemetry), ts, utility: { v, i: 1, p: v } });
const rp = (ts: number, v = 12): RangePoint => {
  const t = tel(ts, v);
  return {
    ts,
    n: 1,
    utility: t.utility,
    battery: t.battery,
    load_p: t.load_p,
    soc_pct: t.soc_pct,
    energy_wh_remaining: t.energy_wh_remaining,
    runtime_min_est: t.runtime_min_est,
    active_source: t.active_source,
    load_level: t.load_level,
    alarms: t.alarms,
    rssi: t.rssi,
  };
};

describe('mergeSeries', () => {
  it('raw history first, live only after the last history point', () => {
    const out = mergeSeries({
      history: [rp(100), rp(102)],
      bucketS: 0,
      live: [tel(102, 99), tel(104), tel(106)],
      from: 0,
      to: 1000,
    });
    expect(out.map((p) => p.ts)).toEqual([100, 102, 104, 106]);
    expect(out[1].utility_v).toBe(12); // history wins on overlap
  });
  it('bucketed history: live after the last bucket end is averaged per bucket', () => {
    const out = mergeSeries({
      history: [rp(0), rp(60)],
      bucketS: 60,
      live: [tel(100, 50), tel(120, 10), tel(122, 14)],
      from: 0,
      to: 1000,
    });
    expect(out.map((p) => p.ts)).toEqual([0, 60, 120]);
    expect(out[2].utility_v).toBe(12);
  });
  it('filters the visible window and handles empty history', () => {
    const out = mergeSeries({ history: [], bucketS: 0, live: [tel(10), tel(12), tel(50)], from: 11, to: 50 });
    expect(out.map((p) => p.ts)).toEqual([12]);
  });
  it('inserts a gap marker when data is missing', () => {
    const out = mergeSeries({ history: [], bucketS: 0, live: [tel(10), tel(12), tel(40)], from: 0, to: 100 });
    expect(out.map((p) => p.ts)).toEqual([10, 12, 14, 40]);
    expect(out[2].utility_v).toBeNull();
  });
});

describe('bucketize and insertGaps', () => {
  it('averages regardless of input order', () => {
    const pts = [fromTelemetry(tel(65, 14)), fromTelemetry(tel(61, 10)), fromTelemetry(tel(5, 1))];
    expect(bucketize(pts, 60).map((p) => [p.ts, p.utility_v])).toEqual([
      [0, 1],
      [60, 12],
    ]);
  });
  it('no gap within 3 intervals', () => {
    const pts = [fromTelemetry(tel(0)), fromTelemetry(tel(6))];
    expect(insertGaps(pts, 2)).toHaveLength(2);
    expect(insertGaps([...pts, fromTelemetry(tel(13))], 2)).toHaveLength(4);
  });
});
