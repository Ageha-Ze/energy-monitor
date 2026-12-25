import { describe, expect, it } from 'vitest';
import type { ChartRow } from '@/lib/series';
import { formatWibStamp, newestFirst, pageSlice, tableResolution, toTableRow } from '@/lib/history-table';

const base: ChartRow = {
  ts: 1_797_000_000, t1: 35.5, t2: 36, t3: null, t1Band: null, t2Band: null, t3Band: null,
  h1: 50.25, h2: 51, h3: null, v: 220.5, i: 1.234, f: 50, pm_v: 226.1, pm_i: 0, pm_f: 0, p: 271.6, e_wh: 1234, pf: 0.95,
  fan1: 0, fan2: 1, fan3: null, mcb: 1,
};

describe('history-table', () => {
  it('prefers raw within retention and row cap, else aggregates', () => {
    const now = 1_800_000_000;
    expect(tableResolution(now - 3600, now, now)).toBe('raw');
    expect(tableResolution(now - 86400, now, now)).toBe('raw');
    expect(tableResolution(now - 7 * 86400, now, now)).toBe('1m');
    expect(tableResolution(now - 10 * 86400 - 3600, now - 10 * 86400, now)).toBe('1m');
    expect(tableResolution(now - 30 * 86400, now, now)).toBe('5m');
  });
  it('formats WIB stamp', () => {
    expect(formatWibStamp(0)).toBe('1970-01-01 07:00:00');
  });
  it('maps a row with decimal comma, hot flags and status text', () => {
    const r = toTableRow(base);
    expect(r.v).toBe('220,5');
    expect([r.plnV, r.plnI, r.f]).toEqual(['226,1', '0,00', '50,0']);
    expect([toTableRow({ ...base, pm_v: null, p: null, pf: null }).plnV, toTableRow({ ...base, p: null }).p]).toEqual(['-', '-']);
    expect(r.i).toBe('1,23');
    expect(r.temps).toEqual(['35,5', '36,0', '-']);
    expect(r.hot).toEqual([false, false, false]);
    expect(toTableRow({ ...base, t1: 39.9, t2: 40 }).hot).toEqual([false, true, false]);
    expect(r.fans.map((f) => f.text)).toEqual(['Mati', 'Menyala', '-']);
    expect(r.mcb).toEqual({ text: 'Terhubung', open: false });
    expect(toTableRow({ ...base, mcb: 0 }).mcb).toEqual({ text: 'Terputus', open: true });
    expect(toTableRow({ ...base, mcb: null }).mcb.open).toBeNull();
  });
  it('sorts newest first without mutating', () => {
    const rows = [{ ...base, ts: 1 }, { ...base, ts: 3 }, { ...base, ts: 2 }];
    expect(newestFirst(rows).map((r) => r.ts)).toEqual([3, 2, 1]);
    expect(rows[0].ts).toBe(1);
  });
  it('paginates and clamps', () => {
    const rows = Array.from({ length: 120 }, (_, k) => k);
    expect(pageSlice(rows, 1).items).toHaveLength(50);
    expect(pageSlice(rows, 3).items).toHaveLength(20);
    expect(pageSlice(rows, 99).page).toBe(3);
    expect(pageSlice(rows, 0).page).toBe(1);
    expect(pageSlice([], 1)).toEqual({ items: [], page: 1, pages: 1 });
  });
});
