import { describe, expect, it } from 'vitest';
import { createValidator } from 'energy-monitor-contract';
import {
  describeError,
  errorEnvelope,
  httpStatusFor,
  isApiEnvelope,
  isAppsScriptEnvelope,
  nextAttemptMs,
  remoteErrorMessage,
  retryDelayMs,
  upstreamHttpErrorCode,
} from '@/lib/api';
import { archiveNote } from '@/lib/series';
import { resolvePublicConfig } from '@/lib/config';
import { csvCell, eventsCsv, exportFilename, readingsCsv, safeFilename, timeUtc, timeWib } from '@/lib/csv';
import { DEMO_CYCLE_S, demoCycleEvents, demoEvents, demoRange, demoTelemetryAt } from '@/lib/demo';
import { windowFor } from '@/lib/ranges';
import { TtlCache } from '@/lib/ttl-cache';

const validator = createValidator();
const T0 = 1794707760; // multiple of DEMO_CYCLE_S
const C0 = T0 / DEMO_CYCLE_S;

describe('demo generator', () => {
  it('produces contract-valid telemetry over full cycles', () => {
    for (let ts = T0; ts < T0 + 3 * DEMO_CYCLE_S; ts += 2) {
      const r = validator.validate('telemetry', demoTelemetryAt(ts), { checkTs: false });
      expect(r.ok, `ts ${ts}: ${r.ok ? '' : r.message}`).toBe(true);
    }
  });
  it('switches source within a cycle and is deterministic', () => {
    expect(demoTelemetryAt(T0 + 10).active_source).toBe('utility');
    expect(demoTelemetryAt(T0 + 200).active_source).toBe('battery');
    expect(demoTelemetryAt(T0 + 200).battery.i).toBeLessThan(0);
    expect(demoTelemetryAt(T0 + 10).battery.i).toBeGreaterThan(0);
    expect(demoTelemetryAt(T0 + 42)).toEqual(demoTelemetryAt(T0 + 42));
  });
  it('produces valid events, ascending seq, transfer after outage', () => {
    for (let c = 0; c < 3; c++) {
      const evs = demoCycleEvents(C0 + c);
      for (const e of evs) expect(validator.validate('event', e, { checkTs: false }).ok).toBe(true);
      const seqs = evs.map((e) => e.seq);
      expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
      const types = evs.map((e) => e.type);
      const down = types.indexOf('utility_down');
      expect(down).toBeGreaterThanOrEqual(0);
      expect(types[down + 1]).toBe('ats_transfer');
    }
    const all = [0, 1, 2].flatMap((c) => demoCycleEvents(C0 + c));
    expect(all.some((e) => e.type === 'battery_low')).toBe(true);
  });
  it('demoEvents returns newest first within limit', () => {
    const evs = demoEvents(undefined, T0 + 3 * DEMO_CYCLE_S, 5);
    expect(evs).toHaveLength(5);
    for (let k = 1; k < evs.length; k++) expect(evs[k - 1].ts).toBeGreaterThanOrEqual(evs[k].ts);
  });
  it('demoRange respects window and bucket alignment', () => {
    expect(demoRange(T0, T0 + 60, 'raw', T0 + 1000).points).toHaveLength(30);
    const m = demoRange(T0, T0 + 600, '1m', T0 + 1000);
    expect(m.points.map((p) => p.ts % 60)).toEqual(Array(10).fill(0));
    expect(demoRange(T0, T0 + 600, 'raw', T0 + 100).points.at(-1)?.ts).toBeLessThanOrEqual(T0 + 100);
  });
});

describe('csv', () => {
  it('guards formula injection and quotes per RFC 4180', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell(-1)).toBe('-1');
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('true');
  });
  it('formats times and filenames', () => {
    expect(timeUtc(1794707996)).toBe('2026-11-15T01:59:56Z');
    expect(timeWib(1794707996)).toBe('2026-11-15 08:59:56');
    expect(exportFilename('readings', 'em-proto-01', 1794700800, 1794787200)).toBe(
      'energy-readings-em-proto-01-20261115T0000Z-20261116T0000Z.csv',
    );
    expect(safeFilename('a"b\r\n.csv')).toBe('a_b__.csv');
    expect(exportFilename('events', 'all', 1794700800, 1794787200)).toBe('energy-events-all-20261115T0000Z-20261116T0000Z.csv');
  });
  it('writes header, CRLF, and contract column order', () => {
    const lines = readingsCsv('em-demo-01', demoRange(T0, T0 + 4, 'raw', T0 + 10).points).split('\r\n');
    expect(lines[0].startsWith('ts,time_utc,time_wib,device_id,n,utility_v')).toBe(true);
    expect(lines[0].endsWith('alarm_battery_critical,rssi')).toBe(true);
    expect(lines).toHaveLength(4);
    const ev = eventsCsv(demoEvents(T0, T0 + DEMO_CYCLE_S, 10));
    expect(ev.split('\r\n')[0]).toBe(
      'ts,time_utc,time_wib,device_id,boot_id,seq,type,severity,detail,utility_v,battery_v,battery_i,load_p,soc_pct,active_source',
    );
  });
});

describe('api envelope', () => {
  it('recognizes contract replies', () => {
    expect(isApiEnvelope({ ok: true, data: {}, meta: {} })).toBe(true);
    expect(isApiEnvelope(errorEnvelope('INVALID_PARAM', 'x', false, 1))).toBe(true);
    expect(isApiEnvelope({ ok: false, error: { code: 'NOPE', message: '' }, meta: {} })).toBe(false);
    expect(isApiEnvelope('<html>')).toBe(false);
  });
  it('maps codes to HTTP status', () => {
    expect(httpStatusFor('INVALID_PARAM')).toBe(400);
    expect(httpStatusFor('RANGE_TOO_LARGE')).toBe(413);
    expect(httpStatusFor('UNAUTHORIZED')).toBe(502);
    expect(httpStatusFor('LOCK_TIMEOUT')).toBe(503);
    expect(httpStatusFor('UPSTREAM_UNAVAILABLE')).toBe(503);
    expect(httpStatusFor('INTERNAL')).toBe(502);
  });
  it('UPSTREAM_UNAVAILABLE is a route code, never an Apps Script code', () => {
    const e = errorEnvelope('UPSTREAM_UNAVAILABLE', 'x', true, 1);
    expect(isApiEnvelope(e)).toBe(true);
    expect(isAppsScriptEnvelope(e)).toBe(false);
    expect(isAppsScriptEnvelope(errorEnvelope('LOCK_TIMEOUT', 'x', true, 1))).toBe(true);
  });
  it('classifies upstream HTTP failures', () => {
    expect(upstreamHttpErrorCode(500)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(503)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(429)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(401)).toBe('INTERNAL');
    expect(upstreamHttpErrorCode(404)).toBe('INTERNAL');
  });
  it('archive note only when the window starts before available_from', () => {
    const fmt = (ts: number) => String(ts);
    expect(archiveNote(undefined, 100, fmt)).toBeNull();
    expect(archiveNote(100, 100, fmt)).toBeNull();
    expect(archiveNote(200, 100, fmt)).toContain('200');
  });
});

describe('config, ranges, cache', () => {
  const prefix = 'emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a';
  it('falls back to demo when prefix is missing or invalid', () => {
    expect(resolvePublicConfig({}).demo).toBe(true);
    expect(resolvePublicConfig({ NEXT_PUBLIC_TOPIC_PREFIX: 'emon/#' }).demo).toBe(true);
    const ok = resolvePublicConfig({ NEXT_PUBLIC_TOPIC_PREFIX: prefix });
    expect(ok.demo).toBe(false);
    expect(ok.mqttUrl).toBe('wss://broker.hivemq.com:8884/mqtt');
    expect(resolvePublicConfig({ NEXT_PUBLIC_TOPIC_PREFIX: prefix, NEXT_PUBLIC_DEMO: '1' }).demo).toBe(true);
  });
  it('aligns range windows for cache hits', () => {
    expect(windowFor('1h', 1794707996)).toEqual({ from: 1794704400, to: 1794708000 });
    expect(windowFor('1h', 1794707999)).toEqual(windowFor('1h', 1794707971));
  });
  it('expires and evicts entries', () => {
    const c = new TtlCache<number>(2);
    c.set('a', 1, 1000, 0);
    expect(c.get('a', 999)).toBe(1);
    expect(c.get('a', 1000)).toBeUndefined();
    c.set('a', 1, 1000, 0);
    c.set('b', 2, 1000, 0);
    c.set('c', 3, 1000, 0);
    expect(c.size).toBe(2);
    expect(c.get('a', 1)).toBeUndefined();
    c.set('z', 9, 0, 0);
    expect(c.get('z', 0)).toBeUndefined();
  });
});

describe('remote retry text (R-10)', () => {
  it('backoff grows and is capped', () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([5000, 10000, 20000, 40000, 60000, 60000]);
  });
  it('schedules a retry only for retryable errors or periodic refresh', () => {
    expect(nextAttemptMs(true, 0, 0)).toBe(5000);
    expect(nextAttemptMs(true, 5, 30_000)).toBe(30_000);
    expect(nextAttemptMs(false, 0, 0)).toBeNull();
    expect(nextAttemptMs(false, 0, 60_000)).toBe(60_000);
  });
  it('mentions a retry only when one is scheduled', () => {
    expect(describeError('UPSTREAM_UNAVAILABLE')).not.toMatch(/Dicoba/);
    expect(describeError('LOCK_TIMEOUT')).not.toMatch(/Dicoba/);
    expect(remoteErrorMessage('UPSTREAM_UNAVAILABLE', null)).not.toMatch(/Dicoba/);
    expect(remoteErrorMessage('UPSTREAM_UNAVAILABLE', 10_000)).toBe(
      'Apps Script sedang tidak terjangkau. Dicoba lagi otomatis dalam 10 detik.',
    );
  });
});
