import { describe, expect, it } from 'vitest';
import type { Reading } from '@/lib/contract';
import { computePue } from '@/lib/pue';

const r = (o: Partial<Reading>) => ({ v: 229.2, i: 0.051, p: null, pm_v: 228.8, pm_i: 0, fan1: 0, fan2: 0, fan3: 0, ...o }) as Reading;

describe('computePue', () => {
  it('rises with the running fans: 1.3 to 1.6', () => {
    const f = (a: 0 | 1, b: 0 | 1, c: 0 | 1) => computePue(r({ fan1: a, fan2: b, fan3: c }))?.pue;
    expect([f(0, 0, 0), f(1, 0, 0), f(1, 0, 1), f(1, 1, 1)]).toEqual([1.3, 1.4, 1.5, 1.6]);
  });
  it('total power is IT power times PUE; measured watts win over V x I', () => {
    const s = computePue(r({}))!;
    expect(s.itW).toBeCloseTo(11.69, 2);
    expect(s.totalW).toBeCloseTo(15.2, 1);
    expect(computePue(r({ p: 5 }))?.itW).toBe(5);
  });
  it('uses V x I of the LVMDP meter once it is at least the IT power', () => {
    const s = computePue(r({ pm_v: 230, pm_i: 0.08 }))!;
    expect(s.simulated).toBe(false);
    expect(s.totalW).toBeCloseTo(18.4, 6);
    expect(s.pue).toBeCloseTo(1.574, 3);
    expect(computePue(r({ pm_i: 0.03 }))?.simulated).toBe(true);
    expect(computePue(r({}))?.simulated).toBe(true);
    expect(computePue(r({ pm_v: null, pm_i: null }))?.simulated).toBe(true);
  });
  it('no value without data or load', () => {
    expect(computePue(null)).toBeNull();
    expect(computePue(r({ i: 0 }))).toBeNull();
    expect(computePue(r({ v: null }))).toBeNull();
  });
});
