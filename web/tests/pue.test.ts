import { describe, expect, it } from 'vitest';
import type { Reading } from '@/lib/contract';
import { simulatePue } from '@/lib/pue';

const r = (o: Partial<Reading>) => ({ v: 229.2, i: 0.051, p: null, fan1: 0, fan2: 0, fan3: 0, ...o }) as Reading;

describe('simulatePue', () => {
  it('rises with the running fans: 1.3 to 1.6', () => {
    const f = (a: 0 | 1, b: 0 | 1, c: 0 | 1) => simulatePue(r({ fan1: a, fan2: b, fan3: c }))?.pue;
    expect([f(0, 0, 0), f(1, 0, 0), f(1, 0, 1), f(1, 1, 1)]).toEqual([1.3, 1.4, 1.5, 1.6]);
  });
  it('total power is IT power times PUE; measured watts win over V x I', () => {
    const s = simulatePue(r({}))!;
    expect(s.itW).toBeCloseTo(11.69, 2);
    expect(s.totalW).toBeCloseTo(15.2, 1);
    expect(simulatePue(r({ p: 5 }))?.itW).toBe(5);
  });
  it('no value without data or load', () => {
    expect(simulatePue(null)).toBeNull();
    expect(simulatePue(r({ i: 0 }))).toBeNull();
    expect(simulatePue(r({ v: null }))).toBeNull();
  });
});
