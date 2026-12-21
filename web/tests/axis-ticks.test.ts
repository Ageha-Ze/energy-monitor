import { describe, expect, it } from 'vitest';
import { fmtNum, niceTicks, tickDecimals, yAxisWidth } from '@/lib/history-format';

describe('tickDecimals', () => {
  it('maps step to decimals', () => {
    expect(tickDecimals(2)).toBe(0);
    expect(tickDecimals(1)).toBe(0);
    expect(tickDecimals(0.5)).toBe(1);
    expect(tickDecimals(0.2)).toBe(1);
    expect(tickDecimals(0.05)).toBe(2);
    expect(tickDecimals(0)).toBe(0);
  });
});

describe('niceTicks', () => {
  it('gives unique labels for a narrow voltage range', () => {
    const t = niceTicks(218.6, 221.4);
    const labels = t.ticks.map((v) => fmtNum(v, t.decimals));
    expect(new Set(labels).size).toBe(labels.length);
    expect(t.ticks[0]).toBeLessThanOrEqual(218.6);
    expect(t.ticks[t.ticks.length - 1]).toBeGreaterThanOrEqual(221.4);
  });
  it('uses a fractional step for a very narrow range', () => {
    const t = niceTicks(219.2, 220.8);
    expect(t.decimals).toBe(1);
    const labels = t.ticks.map((v) => fmtNum(v, t.decimals));
    expect(new Set(labels).size).toBe(labels.length);
  });
  it('uses integers for wide ranges', () => {
    const t = niceTicks(0, 24000);
    expect(t.decimals).toBe(0);
    expect(t.ticks[0]).toBe(0);
    expect(t.ticks[t.ticks.length - 1]).toBeGreaterThanOrEqual(24000);
  });
  it('handles flat data', () => {
    const t = niceTicks(220, 220);
    expect(t.ticks.length).toBeGreaterThan(1);
  });
});

describe('yAxisWidth', () => {
  it('grows with label length', () => {
    expect(yAxisWidth(['24.000'])).toBeGreaterThan(yAxisWidth(['24']));
    expect(yAxisWidth(['24.000'])).toBeGreaterThanOrEqual(60);
  });
  it('has a minimum', () => {
    expect(yAxisWidth([])).toBe(36);
  });
});
