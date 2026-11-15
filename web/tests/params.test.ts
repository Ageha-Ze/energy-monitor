import { describe, expect, it } from 'vitest';
import {
  parseEventsParams,
  parseExportParams,
  parseLatestParams,
  parseRangeParams,
  resolveDownsample,
  toQueryRecord,
} from '@/lib/params';

const q = (s: string) => new URLSearchParams(s);

describe('parseRangeParams', () => {
  it('accepts valid params and drops empty ones', () => {
    expect(parseRangeParams(q('from=1794704400&to=1794708000&downsample=1m&device_id=em-proto-01&x=1'))).toEqual({
      ok: true,
      value: { from: 1794704400, to: 1794708000, downsample: '1m', device_id: 'em-proto-01' },
    });
    expect(parseRangeParams(q('from=&downsample='))).toEqual({ ok: true, value: {} });
  });
  it('rejects milliseconds, floats, too old, and wrong order', () => {
    expect(parseRangeParams(q('from=1794704400000')).ok).toBe(false);
    expect(parseRangeParams(q('from=1794704400.5')).ok).toBe(false);
    expect(parseRangeParams(q('from=1794708000&to=1794708000')).ok).toBe(false);
    expect(parseRangeParams(q('from=1600000000')).ok).toBe(false);
  });
  it('rejects bad enum and device id', () => {
    expect(parseRangeParams(q('downsample=2m')).ok).toBe(false);
    expect(parseRangeParams(q('device_id==cmd')).ok).toBe(false);
    expect(parseRangeParams(q('device_id=EM')).ok).toBe(false);
  });
});

describe('parseEventsParams', () => {
  it('parses type list and limit', () => {
    expect(parseEventsParams(q('type=ats_transfer,utility_down,ats_transfer&limit=50'))).toEqual({
      ok: true,
      value: { type: ['ats_transfer', 'utility_down'], limit: 50 },
    });
  });
  it('rejects unknown type and limit out of range', () => {
    expect(parseEventsParams(q('type=reboot')).ok).toBe(false);
    expect(parseEventsParams(q('limit=0')).ok).toBe(false);
    expect(parseEventsParams(q('limit=501')).ok).toBe(false);
    expect(parseEventsParams(q('limit=abc')).ok).toBe(false);
  });
});

describe('parseExportParams', () => {
  it('defaults kind to readings and keeps only relevant filters', () => {
    expect(parseExportParams(q('type=boot&downsample=raw'))).toEqual({ ok: true, value: { kind: 'readings', downsample: 'raw' } });
    expect(parseExportParams(q('kind=events&type=boot&downsample=raw'))).toEqual({
      ok: true,
      value: { kind: 'events', type: ['boot'] },
    });
  });
  it('rejects unknown kind', () => {
    expect(parseExportParams(q('kind=status')).ok).toBe(false);
  });
});

describe('helpers', () => {
  it('latest takes only device_id', () => {
    expect(parseLatestParams(q('device_id=em-sim-01'))).toEqual({ ok: true, value: { device_id: 'em-sim-01' } });
  });
  it('serializes to Apps Script query form', () => {
    expect(toQueryRecord({ from: 1, type: ['boot', 'ats_transfer'], x: undefined })).toEqual({
      from: '1',
      type: 'boot,ats_transfer',
    });
  });
  it('resolves auto downsample like Apps Script', () => {
    expect(resolveDownsample(undefined, 7200)).toBe('raw');
    expect(resolveDownsample('auto', 7201)).toBe('1m');
    expect(resolveDownsample('auto', 2 * 86400)).toBe('1m');
    expect(resolveDownsample('auto', 14 * 86400)).toBe('15m');
    expect(resolveDownsample('auto', 15 * 86400)).toBe('1h');
    expect(resolveDownsample('5m', 60)).toBe('5m');
  });
});
