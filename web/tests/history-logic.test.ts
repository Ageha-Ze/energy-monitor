import { describe, expect, it } from 'vitest';
import { READING_1M_COLUMNS, READING_COLUMNS, EVENT_COLUMNS, EVENT_TYPES, formatWib, parseWibTimestamp } from 'energy-monitor-contract/core';
import type { RangeData } from 'energy-monitor-contract';
import { RouteErrorFixture } from './history-fixtures';
import {
  describeError, httpStatusFor, isApiEnvelope, isAppsScriptEnvelope, nextAttemptMs, upstreamHttpErrorCode,
} from '@/lib/api';
import { csvCell, eventsCsv, exportFilename, readings1mCsv, readingsCsv, safeFilename, toCsv } from '@/lib/csv';
import { EVENT_TYPE_LABEL, NO_FILTER, filterEvents } from '@/lib/event-labels';
import { fromWibInput, resolveRangeWindow, toWibInput } from '@/lib/export-range';
import { axisFormatter, fmtNum, formatSpan, formatWibFull } from '@/lib/history-format';
import { effectiveResolution, estimateRows, parseEventsParams, parseExportParams, parseRangeParams, toQueryRecord } from '@/lib/params';
import { windowFor } from '@/lib/ranges';
import {
  buildTimeline, energyUsedWh, frozenSpans, insertGaps, normalizeRange, roomTempStat, timelineSeconds, type ChartRow,
} from '@/lib/series';
import { TtlCache } from '@/lib/ttl-cache';
import {
  demoAllEvents, demoContext, demoEventsResponse, demoExportResponse, demoLatest, demoRangeResponse, demoReading,
} from '@/lib/server/demo-history';

const q = (s: string) => new URLSearchParams(s);
const T0 = 1_797_000_000; // 2026-12-11 or so, inside the supported window

describe('params', () => {
  it('range requires from and to, accepts resolution', () => {
    expect(parseRangeParams(q(`from=${T0}&to=${T0 + 3600}&resolution=1m`))).toEqual({
      ok: true, value: { from: T0, to: T0 + 3600, resolution: '1m' },
    });
    const missing = parseRangeParams(q(`from=${T0}`));
    expect(missing.ok).toBe(false);
    expect(parseRangeParams(q(`from=${T0 + 5}&to=${T0}`)).ok).toBe(false);
    expect(parseRangeParams(q(`from=abc&to=${T0}`)).ok).toBe(false);
    expect(parseRangeParams(q(`from=${T0}&to=${T0 + 60}&resolution=2m`)).ok).toBe(false);
  });
  it('flags RANGE_TOO_LARGE for over 90 days and for too many bucket rows', () => {
    const r = parseRangeParams(q(`from=${T0}&to=${T0 + 91 * 86400}`));
    expect(r).toMatchObject({ ok: false, code: 'RANGE_TOO_LARGE' });
    // 20 days at 1m = 28800 rows
    const rows = parseRangeParams(q(`from=${T0}&to=${T0 + 20 * 86400}&resolution=1m`));
    expect(rows).toMatchObject({ ok: false, code: 'RANGE_TOO_LARGE' });
    expect(parseRangeParams(q(`from=${T0}&to=${T0 + 20 * 86400}`)).ok).toBe(true); // auto = 15m
  });
  it('events: optional range, limit 1 to 500', () => {
    expect(parseEventsParams(q(''))).toEqual({ ok: true, value: {} });
    expect(parseEventsParams(q('limit=500'))).toEqual({ ok: true, value: { limit: 500 } });
    expect(parseEventsParams(q('limit=501')).ok).toBe(false);
    expect(parseEventsParams(q('limit=0')).ok).toBe(false);
  });
  it('export: kind default readings, resolution ignored for events', () => {
    expect(parseExportParams(q(`from=${T0}&to=${T0 + 60}`))).toEqual({ ok: true, value: { kind: 'readings', from: T0, to: T0 + 60 } });
    expect(parseExportParams(q(`kind=events&from=${T0}&to=${T0 + 60}&resolution=1h`))).toEqual({
      ok: true, value: { kind: 'events', from: T0, to: T0 + 60 },
    });
    expect(parseExportParams(q(`kind=x&from=${T0}&to=${T0 + 60}`)).ok).toBe(false);
  });
  it('serializes query record without undefined', () => {
    expect(toQueryRecord({ from: 1, to: 2, resolution: undefined })).toEqual({ from: '1', to: '2' });
  });
});

describe('resolution', () => {
  it('auto follows contract thresholds', () => {
    const r = (h: number) => effectiveResolution(undefined, T0, T0 + h * 3600);
    expect(r(1)).toBe('raw');
    expect(r(2)).toBe('raw');
    expect(r(6)).toBe('1m');
    expect(r(24)).toBe('5m');
    expect(r(7 * 24)).toBe('15m');
    expect(r(30 * 24)).toBe('1h');
    expect(effectiveResolution('raw', T0, T0 + 30 * 86400)).toBe('raw');
  });
  it('estimates rows with bucket alignment', () => {
    expect(estimateRows(T0, T0 + 3600, 'raw')).toBe(720);
    expect(estimateRows(0 + 60, 60 * 11, '1m')).toBe(10);
    expect(estimateRows(T0, T0 + 86400, '1h')).toBeGreaterThanOrEqual(24);
  });
});

describe('ranges and WIB inputs', () => {
  it('aligns preset windows', () => {
    const w = windowFor('1h', T0 + 3);
    expect(w.to - w.from).toBe(3600);
    expect(w.to % 10).toBe(0);
    expect(windowFor('1h', T0 + 1)).toEqual(windowFor('1h', T0 + 4));
  });
  it('round-trips datetime-local as WIB', () => {
    expect(fromWibInput('2026-12-20T07:00')).toBe(parseWibTimestamp('2026-12-20 07:00:00'));
    expect(toWibInput(parseWibTimestamp('2026-12-20 07:00:00') as number)).toBe('2026-12-20T07:00');
    expect(fromWibInput('2026-02-31T10:00')).toBeNull();
    expect(fromWibInput('')).toBeNull();
  });
  it('validates custom range', () => {
    expect(resolveRangeWindow({ mode: 'custom', from: '2026-12-20T07:00', to: '2026-12-20T08:00' })).toMatchObject({ ok: true });
    expect(resolveRangeWindow({ mode: 'custom', from: '2026-12-20T08:00', to: '2026-12-20T07:00' })).toMatchObject({ ok: false });
    expect(resolveRangeWindow({ mode: 'custom', from: '2026-01-01T00:00', to: '2026-12-20T00:00' })).toMatchObject({ ok: false });
    expect(resolveRangeWindow({ mode: 'custom', from: '', to: '' })).toMatchObject({ ok: false });
  });
});

describe('chart rows', () => {
  const raw = { ts_wib: '', v: 220, i: 0.05, f: 50, p: null, e_wh: null, pf: null, pm_v: 220, pm_i: 0, pm_f: null, t1: 31, h1: 60, t2: 31, h2: 60, t3: 31, h3: 60, fan1: 1, fan2: 0, fan3: 0, mcb: 1 };
  it('blanks sensors sent as 0 and adds PUE', () => {
    const data = { resolution: 'raw', rows: [{ ...raw, ts: 1 }, { ...raw, ts: 6, t1: 0, h1: 0, i: 0 }] } as unknown as Parameters<typeof normalizeRange>[0];
    const { rows } = normalizeRange(data);
    expect(rows.map((r) => [r.t1, r.h1, r.t2, r.pue])).toEqual([[31, 60, 31, 1.4], [null, null, 31, null]]);
  });
});

const row = (ts: number, over: Partial<ChartRow> = {}): ChartRow => ({
  ts, t1: 30, t2: 31, t3: 32, t1Band: null, t2Band: null, t3Band: null, h1: 50, h2: 50, h3: 50,
  v: 220, i: 0.1, f: 50, pm_v: 220, pm_i: 0, pm_f: 0, p: 3, e_wh: 100, pf: 0.28, pue: null, fan1: 0, fan2: 0, fan3: 0, mcb: 1, ...over,
});

describe('series', () => {
  it('normalizes raw and bucketed rows', () => {
    const ctx = demoContext(T0);
    const raw = { resolution: 'raw', from: T0, to: T0 + 10, rows: [demoReading(T0 + 5, ctx), demoReading(T0, ctx), demoReading(T0, ctx)] } as RangeData;
    const s = normalizeRange(raw);
    expect(s.rows.map((r) => r.ts)).toEqual([T0, T0 + 5]);
    expect(s.hasBand).toBe(false);
    expect(s.bucketS).toBe(0);
    const r1m = demoRangeResponse({ from: T0 - 3600, to: T0, resolution: '1m' }, T0 + 100);
    if (!r1m.ok) throw new Error('range failed');
    const m = normalizeRange(r1m.data);
    expect(m.bucketS).toBe(60);
    expect(m.hasBand).toBe(true);
    expect(m.rows[0].t1Band?.[0]).toBeLessThanOrEqual(m.rows[0].t1 as number);
  });
  it('treats mcb_min 0 as a trip within the bucket', () => {
    const data = {
      resolution: '1m', from: 0, to: 60, rows: [{ ts: 0, ts_wib: '', count: 12, mcb_last: 1, mcb_min: 0, fan1_last: 0, fan2_last: 0, fan3_last: 0 }],
    } as unknown as RangeData;
    expect(normalizeRange(data).rows[0].mcb).toBe(0);
  });
  it('inserts a null row at gaps', () => {
    const rows = [row(0), row(5), row(100), row(105)];
    const out = insertGaps(rows, 0);
    expect(out).toHaveLength(5);
    expect(out[2].t1).toBeNull();
    expect(out[2].ts).toBe(10);
    // 1m buckets: 60 apart is continuous, 180 apart is a gap
    expect(insertGaps([row(0), row(60)], 60)).toHaveLength(2);
    expect(insertGaps([row(0), row(180)], 60)).toHaveLength(3);
  });
  it('builds fan timelines with merged segments and no-data gaps', () => {
    const rows = [row(0, { fan1: 0 }), row(5, { fan1: 1 }), row(10, { fan1: 1 }), row(15, { fan1: 0 }), row(200, { fan1: 1 })];
    const seg = buildTimeline(rows, 'fan1', 0, 0, 205);
    expect(seg).toEqual([
      { from: 0, to: 5, state: 'off' },
      { from: 5, to: 15, state: 'on' },
      { from: 15, to: 20, state: 'off' },
      { from: 20, to: 200, state: 'nodata' },
      { from: 200, to: 205, state: 'on' },
    ]);
    expect(timelineSeconds(seg, 'on')).toBe(15);
  });
  it('clips timelines to the window and marks leading and trailing no data', () => {
    const rows = [row(100, { mcb: 0 }), row(105, { mcb: 0 }), row(110, { mcb: 1 })];
    const seg = buildTimeline(rows, 'mcb', 0, 50, 300);
    expect(seg[0]).toEqual({ from: 50, to: 100, state: 'nodata' });
    expect(seg[1]).toEqual({ from: 100, to: 110, state: 'off' });
    expect(seg.at(-1)).toEqual({ from: 115, to: 300, state: 'nodata' });
    expect(buildTimeline([], 'mcb', 0, 0, 10)).toEqual([{ from: 0, to: 10, state: 'nodata' }]);
  });
  it('finds frozen spans of 120 s or more and ignores short or null runs', () => {
    const rows: ChartRow[] = [];
    for (let k = 0; k < 10; k++) rows.push(row(k * 5, { t1: 30 + k })); // changing
    for (let k = 10; k < 40; k++) rows.push(row(k * 5)); // identical for 150 s
    for (let k = 40; k < 45; k++) rows.push(row(k * 5, { t1: 40 + k }));
    expect(frozenSpans(rows, 0)).toEqual([{ from: 50, to: 195 }]);
    const nulls = Array.from({ length: 40 }, (_, k) =>
      row(k * 5, { t1: null, t2: null, t3: null, h1: null, h2: null, h3: null, v: null, i: null, p: null, e_wh: null, pf: null, f: null, pm_v: null, pm_i: null }));
    expect(frozenSpans(nulls, 0)).toEqual([]);
    expect(frozenSpans(Array.from({ length: 10 }, (_, k) => row(k * 5)), 0)).toEqual([]);
  });
  it('energy used sums positive steps and handles a meter reset', () => {
    expect(energyUsedWh([row(0, { e_wh: 10 }), row(5, { e_wh: 15 }), row(10, { e_wh: 3 }), row(15, { e_wh: 8 })])).toBe(5 + 3 + 5);
    expect(energyUsedWh([row(0, { e_wh: null })])).toBeNull();
  });
  it('room temperature stat uses bucket min and max', () => {
    const rows = [row(0, { t1: 36, t1Band: [35, 37] }), row(60, { t1: 34, t1Band: [33.5, 34.5] })];
    expect(roomTempStat(rows, 1)).toEqual({ min: 33.5, max: 37, avg: 35 });
  });
});

describe('csv', () => {
  it('guards formulas, quotes, nulls and uses LF', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe('');
    expect(toCsv(['a', 'b'], [{ a: 1, b: null }])).toBe('a,b\n1,\n');
  });
  it('filenames follow the contract pattern in WIB', () => {
    const from = parseWibTimestamp('2026-12-20 00:00:00') as number;
    expect(exportFilename('readings', from, from + 86400)).toBe('readings_20261220_20261221.csv');
    expect(exportFilename('events', from, from + 86400)).toBe('events_20261220_20261221.csv');
    expect(safeFilename('a"b\r\n.csv')).toBe('a_b__.csv');
    expect(safeFilename('')).toBe('export.csv');
  });
});

describe('error mapping and envelopes', () => {
  it('maps upstream HTTP status', () => {
    expect(upstreamHttpErrorCode(503)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(429)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(404)).toBe('INTERNAL');
  });
  it('uses the contract status table', () => {
    expect(httpStatusFor('INVALID_PARAM')).toBe(400);
    expect(httpStatusFor('RANGE_TOO_LARGE')).toBe(413);
    expect(httpStatusFor('UNAUTHORIZED')).toBe(502);
    expect(httpStatusFor('UPSTREAM_UNAVAILABLE')).toBe(503);
  });
  it('recognizes envelopes', () => {
    const err = RouteErrorFixture('UPSTREAM_UNAVAILABLE');
    expect(isApiEnvelope(err)).toBe(true);
    expect(isAppsScriptEnvelope(err)).toBe(false); // route-only code
    expect(isAppsScriptEnvelope(RouteErrorFixture('LOCK_TIMEOUT'))).toBe(true);
    expect(isApiEnvelope({ ok: true, data: {}, meta: {} })).toBe(true);
    expect(isApiEnvelope({ ok: false, error: { code: 'NOPE', message: 'x' }, meta: {} })).toBe(false);
    expect(isApiEnvelope(null)).toBe(false);
  });
  it('messages are Indonesian and have no em dash; retry only when scheduled', () => {
    for (const c of ['RANGE_TOO_LARGE', 'UNAUTHORIZED', 'INTERNAL', 'UPSTREAM_UNAVAILABLE', 'NETWORK'] as const) {
      expect(describeError(c)).not.toContain('\u2014');
    }
    expect(nextAttemptMs(false, 0, 0)).toBeNull();
    expect(nextAttemptMs(true, 0, 0)).toBe(5000);
    expect(nextAttemptMs(true, 10, 0)).toBe(60000);
    expect(nextAttemptMs(true, 3, 30000)).toBe(30000);
  });
  it('ttl cache expires and evicts', () => {
    const c = new TtlCache<number>(2);
    c.set('a', 1, 1000, 0);
    expect(c.get('a', 999)).toBe(1);
    expect(c.get('a', 1000)).toBeUndefined();
    c.set('a', 1, 1000, 0); c.set('b', 2, 1000, 0); c.set('c', 3, 1000, 0);
    expect(c.get('a', 1)).toBeUndefined();
    expect(c.size).toBe(2);
  });
});

describe('events', () => {
  it('has an Indonesian label for every contract event type', () => {
    for (const t of EVENT_TYPES) {
      expect(EVENT_TYPE_LABEL[t]).toBeTruthy();
      expect(EVENT_TYPE_LABEL[t]).not.toContain('\u2014');
    }
  });
  it('filters by type, room, severity', () => {
    const now = T0 + 86400;
    const all = demoAllEvents(now);
    expect(filterEvents(all, NO_FILTER)).toHaveLength(all.length);
    expect(filterEvents(all, { ...NO_FILTER, type: 'mcb_trip' }).every((e) => e.type === 'mcb_trip')).toBe(true);
    expect(filterEvents(all, { ...NO_FILTER, room: 2 }).every((e) => e.room === 2)).toBe(true);
    expect(filterEvents(all, { ...NO_FILTER, room: 'panel' }).every((e) => e.room === null)).toBe(true);
    expect(filterEvents(all, { ...NO_FILTER, severity: 'critical' }).every((e) => e.severity === 'critical')).toBe(true);
  });
});

describe('formatting', () => {
  it('formats WIB, numbers, spans', () => {
    const ts = parseWibTimestamp('2026-12-20 15:54:00') as number;
    expect(formatWibFull(ts)).toBe('20 Des 2026 15:54:00');
    expect(axisFormatter(3600)(ts)).toBe('15:54');
    expect(axisFormatter(7 * 86400)(ts)).toBe('20 Des 15:54');
    expect(fmtNum(36.04, 1)).toBe('36,0');
    expect(fmtNum(null)).toBe('-');
    expect(formatSpan(45)).toBe('45 detik');
    expect(formatSpan(7500)).toBe('2 jam 5 menit');
  });
});

describe('demo history', () => {
  const now = parseWibTimestamp('2026-12-20 12:00:00') as number;
  const ctx = demoContext(now);

  it('is deterministic and keeps temperatures around the thresholds', () => {
    expect(demoReading(now, ctx)).toEqual(demoReading(now, ctx));
    const temps: number[] = [];
    for (let t = now - 86400; t < now; t += 60) temps.push(demoReading(t, ctx).t1 as number);
    expect(Math.min(...temps)).toBeLessThan(35);
    expect(Math.max(...temps)).toBeGreaterThanOrEqual(36);
  });
  it('relay follows 36 on / 35 off hysteresis and fans need the MCB', () => {
    let on = false;
    for (let t = now - 2 * 86400; t < now; t += 5) {
      const r = demoReading(t, ctx);
      if (r.t1 !== null && r.t1 >= 36) on = true;
      else if (r.t1 !== null && r.t1 < 35) on = false;
      if (t > now - 86400 + 3 * 3600) expect(r.k1 === 1).toBe(on);
      expect(r.fan1).toBe(r.k1 === 1 && r.mcb === 1 ? 1 : 0);
    }
  });
  it('contains one MCB trip and a frozen period', () => {
    const tripEvents = demoAllEvents(now).filter((e) => e.type === 'mcb_trip');
    expect(tripEvents).toHaveLength(1);
    expect(demoReading(ctx.tripFrom + 60, ctx).mcb).toBe(0);
    expect(demoReading(ctx.tripFrom + 60, ctx).fan1).toBe(0);
    const a = demoReading(ctx.freezeFrom + 10, ctx);
    const b = demoReading(ctx.freezeFrom + 600, ctx);
    expect([a.t1, a.h2, a.v, a.p, a.e_wh]).toEqual([b.t1, b.h2, b.v, b.p, b.e_wh]);
    const r = demoRangeResponse({ from: ctx.freezeFrom - 300, to: ctx.freezeTo + 300, resolution: 'raw' }, now);
    if (!r.ok) throw new Error('range failed');
    const spans = frozenSpans(normalizeRange(r.data).rows, 0);
    expect(spans).toHaveLength(1);
    expect(spans[0].to - spans[0].from).toBeGreaterThan(800);
  });
  it('events are newest first and use contract types', () => {
    const ev = demoAllEvents(now);
    expect(ev.length).toBeGreaterThan(20);
    for (let k = 1; k < ev.length; k++) expect(ev[k - 1].ts).toBeGreaterThanOrEqual(ev[k].ts);
    for (const e of ev) expect(EVENT_TYPES).toContain(e.type);
    const res = demoEventsResponse({ from: now - 3600, to: now, limit: 5 }, now);
    expect(res.data.events.length).toBeLessThanOrEqual(5);
  });
  it('range envelope: auto resolution, ascending rows, RANGE_TOO_LARGE', () => {
    const r = demoRangeResponse({ from: now - 3600, to: now }, now);
    if (!r.ok) throw new Error('fail');
    expect(r.data.resolution).toBe('raw');
    const ts = r.data.rows.map((x) => x.ts);
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
    const d = demoRangeResponse({ from: now - 86400, to: now }, now);
    if (!d.ok) throw new Error('fail');
    expect(d.data.resolution).toBe('5m');
    expect(d.data.rows).toHaveLength(288);
    const big = demoRangeResponse({ from: now - 3 * 86400, to: now, resolution: 'raw' }, now);
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.error.code).toBe('RANGE_TOO_LARGE');
  });
  it('latest has a reading, age and up to 20 events', () => {
    const l = demoLatest(now);
    expect(l.data.reading?.ts).toBeLessThanOrEqual(now);
    expect(l.data.age_s).toBeLessThan(10);
    expect(l.data.events.length).toBeLessThanOrEqual(20);
  });
  it('export CSV has contract columns', () => {
    const rawCsv = demoExportResponse({ kind: 'readings', from: now - 600, to: now }, now);
    if (!rawCsv.ok) throw new Error('fail');
    expect(rawCsv.data.csv.split('\n')[0]).toBe(READING_COLUMNS.join(','));
    expect(rawCsv.data.csv.endsWith('\n')).toBe(true);
    expect(rawCsv.data.csv).not.toContain('\r');
    expect(rawCsv.data.filename).toMatch(/^readings_\d{8}_\d{8}\.csv$/);
    const m = demoExportResponse({ kind: 'readings', from: now - 7200, to: now, resolution: '1m' }, now);
    if (!m.ok) throw new Error('fail');
    expect(m.data.csv.split('\n')[0]).toBe(READING_1M_COLUMNS.join(','));
    expect(m.data.rows).toBe(m.data.csv.trim().split('\n').length - 1);
    const e = demoExportResponse({ kind: 'events', from: now - 86400, to: now }, now);
    if (!e.ok) throw new Error('fail');
    expect(e.data.csv.split('\n')[0]).toBe(EVENT_COLUMNS.join(','));
  });
  it('csv helpers accept contract rows', () => {
    expect(readingsCsv([]).trim()).toBe(READING_COLUMNS.join(','));
    expect(readings1mCsv([]).trim()).toBe(READING_1M_COLUMNS.join(','));
    expect(eventsCsv([]).trim()).toBe(EVENT_COLUMNS.join(','));
    expect(formatWib(0)).toBe('1970-01-01 07:00:00');
  });
});
