// Synthetic panel history for demo mode (APPS_SCRIPT_URL or APPS_SCRIPT_TOKEN empty).
// Deterministic function of time, so any window can be produced without storage:
// room temperatures oscillate around 35 to 36 C (rack 01 passes 40 C every 4 hours), relays follow the 36 on / 35 off hysteresis,
// one MCB trip (yesterday) and one frozen-data period (two days ago), both anchored to WIB midnight.
import {
  DOWNSAMPLE_BUCKET_S,
  DEFAULT_EVENT_LIMIT,
  FAN_OFF_C,
  FAN_ON_C,
  MAX_EVENT_LIMIT,
  MAX_RANGE_ROWS,
  SCHEMA_VERSION,
  WIB_OFFSET_S,
  alignRange,
  deriveEvents,
  formatWib,
  resolveResolution,
} from 'energy-monitor-contract/core';
import type {
  ApiSuccess,
  Bit,
  EventsData,
  ExportCsvData,
  LatestData,
  PanelEvent,
  RangeData,
  Reading,
  Reading1m,
  RouteError,
} from 'energy-monitor-contract';
import { errorEnvelope } from '../api';
import { eventsCsv, exportFilename, readings1mCsv, readingsCsv } from '../csv';
import type { EventsParams, ExportParams, RangeParams } from '../params';

const STEP = 5;
const EVENT_LOOKBACK_S = 14 * 86400;

export interface DemoContext {
  tripFrom: number;
  tripTo: number;
  freezeFrom: number;
  freezeTo: number;
}

/** Anchors depend only on the WIB calendar day of `now`. */
export function demoContext(now: number): DemoContext {
  const midnight = Math.floor((now + WIB_OFFSET_S) / 86400) * 86400 - WIB_OFFSET_S;
  const tripFrom = midnight - 86400 + 14 * 3600 + 20 * 60;
  const freezeFrom = midnight - 2 * 86400 + 3 * 3600 + 10 * 60;
  return { tripFrom, tripTo: tripFrom + 7 * 60, freezeFrom, freezeTo: freezeFrom + 15 * 60 };
}

function noise(n: number): number {
  let x = Math.imul(n | 0, 0x85ebca6b) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return ((x >>> 0) / 4294967295) * 2 - 1;
}
const r1 = (v: number) => Math.round(v * 10) / 10;

const PERIOD_S = [4800, 5700, 6600];
const PHASE_S = [0, 1500, 3100];

/** Room temperature, 0.1 C resolution like the XY-MD02. */
export function demoTemp(room: 1 | 2 | 3, ts: number): number {
  const k = room - 1;
  const base = 35.5 + 2.1 * Math.sin((2 * Math.PI * (ts + PHASE_S[k])) / PERIOD_S[k]) + 0.5 * Math.sin((2 * Math.PI * ts) / 86400 + k);
  // Rack 01 gets a short surge every 4 hours that passes the 40 C alarm.
  const surge = room === 1 ? 3.2 * Math.max(0, Math.cos((2 * Math.PI * (ts - 1200)) / 14400)) ** 8 : 0;
  return r1(base + surge + 0.1 * noise(Math.floor(ts / STEP) * 3 + k));
}

/** Relay state with 36 on / 35 off hysteresis, found by scanning back to the last crossing. */
function relayAt(room: 1 | 2 | 3, ts: number, scanStep = STEP): Bit {
  for (let t = ts; t > ts - 6 * 3600; t -= scanStep) {
    const T = demoTemp(room, t);
    if (T >= FAN_ON_C) return 1;
    if (T < FAN_OFF_C) return 0;
  }
  return 0;
}

const inside = (ts: number, a: number, b: number) => ts >= a && ts < b;

/** scanStep 5 is exact on the 5 s grid; bucket aggregation passes a coarser step for speed. */
export function demoReading(ts: number, ctx: DemoContext, scanStep = STEP): Reading {
  const frozen = inside(ts, ctx.freezeFrom, ctx.freezeTo);
  const m = frozen ? ctx.freezeFrom : ts; // measurement time
  const mcb: Bit = inside(ts, ctx.tripFrom, ctx.tripTo) ? 0 : 1;
  // A stuck gateway repeats its last values, relay states included.
  const k: Bit[] = [relayAt(1, m, scanStep), relayAt(2, m, scanStep), relayAt(3, m, scanStep)];
  const fan = k.map((x) => (x === 1 && mcb === 1 ? 1 : 0)) as Bit[];
  const fanCount = fan.reduce<number>((s, x) => s + x, 0);
  const i = Math.round((0.05 + 0.13 * fanCount + 0.003 * noise(Math.floor(m / STEP) + 11)) * 1000) / 1000;
  const v = r1(219.5 + 1.2 * Math.sin(m / 700) + 0.3 * noise(Math.floor(m / STEP) + 5));
  const t = ([1, 2, 3] as const).map((n) => demoTemp(n, m));
  return {
    ts,
    ts_wib: formatWib(ts),
    v,
    i,
    f: 50,
    p: null,
    e_wh: null,
    pf: null,
    pzem_alarm: null,
    pm_v: r1(v - 0.2 + 0.2 * noise(Math.floor(m / STEP) + 8)),
    pm_i: Math.round((i * 1.15 + 0.004 * noise(Math.floor(m / STEP) + 9)) * 1000) / 1000,
    pm_f: null,
    t1: t[0], h1: r1(50 - 2.5 * (t[0] - 35.5) + 0.3 * noise(Math.floor(m / STEP) + 21)),
    t2: t[1], h2: r1(51 - 2.5 * (t[1] - 35.5) + 0.3 * noise(Math.floor(m / STEP) + 22)),
    t3: t[2], h3: r1(50.5 - 2.5 * (t[2] - 35.5) + 0.3 * noise(Math.floor(m / STEP) + 23)),
    k1: k[0], k2: k[1], k3: k[2],
    mcb,
    fan1: fan[0], fan2: fan[1], fan3: fan[2],
    extra: null,
  };
}

// ---------- Buckets ----------

type NumKey = keyof Reading;
function avg(rows: readonly Reading[], key: NumKey): number | null {
  let s = 0;
  let n = 0;
  for (const r of rows) {
    const v = r[key];
    if (typeof v === 'number') {
      s += v;
      n++;
    }
  }
  return n ? Math.round((s / n) * 1000) / 1000 : null;
}
function ext(rows: readonly Reading[], key: NumKey, fn: (a: number, b: number) => number): number | null {
  let out: number | null = null;
  for (const r of rows) {
    const v = r[key];
    if (typeof v === 'number') out = out === null ? v : fn(out, v);
  }
  return out;
}

function minuteBucket(ts: number, perMin: number, ctx: DemoContext): Reading1m {
  const rows: Reading[] = [];
  for (let j = 0; j < perMin; j++) rows.push(demoReading(ts + Math.floor((j * 60) / perMin / STEP) * STEP, ctx, perMin >= 12 ? STEP : 15));
  const last = rows[rows.length - 1];
  return {
    ts, ts_wib: formatWib(ts), count: rows.length,
    v_avg: avg(rows, 'v'), i_avg: avg(rows, 'i'), p_avg: avg(rows, 'p'), e_wh_last: last.e_wh,
    f_avg: avg(rows, 'f'), pf_avg: avg(rows, 'pf'), pzem_alarm_max: null,
    pm_v_avg: avg(rows, 'pm_v'), pm_i_avg: avg(rows, 'pm_i'), pm_f_avg: avg(rows, 'pm_f'),
    t1_avg: avg(rows, 't1'), t1_min: ext(rows, 't1', Math.min), t1_max: ext(rows, 't1', Math.max), h1_avg: avg(rows, 'h1'),
    t2_avg: avg(rows, 't2'), t2_min: ext(rows, 't2', Math.min), t2_max: ext(rows, 't2', Math.max), h2_avg: avg(rows, 'h2'),
    t3_avg: avg(rows, 't3'), t3_min: ext(rows, 't3', Math.min), t3_max: ext(rows, 't3', Math.max), h3_avg: avg(rows, 'h3'),
    k1_last: last.k1, k2_last: last.k2, k3_last: last.k3, mcb_last: last.mcb,
    mcb_min: Math.min(...rows.map((r) => r.mcb)) as Bit,
    fan1_last: last.fan1, fan2_last: last.fan2, fan3_last: last.fan3,
  };
}

function wavg(rows: readonly Reading1m[], key: keyof Reading1m): number | null {
  let s = 0;
  let n = 0;
  for (const r of rows) {
    const v = r[key];
    if (typeof v === 'number') {
      s += v * r.count;
      n += r.count;
    }
  }
  return n ? Math.round((s / n) * 1000) / 1000 : null;
}
function ext1m(rows: readonly Reading1m[], key: keyof Reading1m, fn: (a: number, b: number) => number): number | null {
  let out: number | null = null;
  for (const r of rows) {
    const v = r[key];
    if (typeof v === 'number') out = out === null ? v : fn(out, v);
  }
  return out;
}

/** Combines minute buckets into a coarser bucket (count-weighted averages), like Apps Script does. */
function combine(ts: number, rows: readonly Reading1m[]): Reading1m {
  const last = rows[rows.length - 1];
  const keys = ['v_avg', 'i_avg', 'p_avg', 'f_avg', 'pf_avg', 'pm_v_avg', 'pm_i_avg', 'pm_f_avg', 't1_avg', 'h1_avg', 't2_avg', 'h2_avg', 't3_avg', 'h3_avg'] as const;
  const out: Record<string, number | null> = {};
  for (const k of keys) out[k] = wavg(rows, k);
  return {
    ...(out as Pick<Reading1m, (typeof keys)[number]>),
    ts, ts_wib: formatWib(ts), count: rows.reduce((s, r) => s + r.count, 0),
    e_wh_last: last.e_wh_last, pzem_alarm_max: null,
    t1_min: ext1m(rows, 't1_min', Math.min), t1_max: ext1m(rows, 't1_max', Math.max),
    t2_min: ext1m(rows, 't2_min', Math.min), t2_max: ext1m(rows, 't2_max', Math.max),
    t3_min: ext1m(rows, 't3_min', Math.min), t3_max: ext1m(rows, 't3_max', Math.max),
    k1_last: last.k1_last, k2_last: last.k2_last, k3_last: last.k3_last,
    mcb_last: last.mcb_last, mcb_min: Math.min(...rows.map((r) => r.mcb_min)) as Bit,
    fan1_last: last.fan1_last, fan2_last: last.fan2_last, fan3_last: last.fan3_last,
  };
}

function samplesPerMinute(spanS: number): number {
  return spanS <= 3 * 3600 ? 12 : spanS <= 3 * 86400 ? 3 : 1;
}

function bucketRows(from: number, to: number, bucketS: number, ctx: DemoContext): Reading1m[] {
  const perMin = samplesPerMinute(to - from);
  const minutes: Reading1m[] = [];
  for (let ts = from; ts < to; ts += 60) minutes.push(minuteBucket(ts, perMin, ctx));
  if (bucketS === 60) return minutes;
  const per = bucketS / 60;
  const out: Reading1m[] = [];
  for (let k = 0; k < minutes.length; k += per) out.push(combine(minutes[k].ts, minutes.slice(k, k + per)));
  return out;
}

// ---------- Events ----------

let eventCache: { key: number; events: PanelEvent[] } | null = null;

/** Events of the last 14 days, newest first, derived with the contract's deriveEvents. */
export function demoAllEvents(now: number): PanelEvent[] {
  const key = Math.floor(now / 900);
  if (eventCache?.key === key) return eventCache.events;
  const ctx = demoContext(now);
  const end = Math.floor(now / STEP) * STEP;
  const out: PanelEvent[] = [];
  const relay: Bit[] = [0, 0, 0];
  let prev: Reading | null = null;
  let state = null as ReturnType<typeof deriveEvents>['state'] | null;
  for (let ts = end - EVENT_LOOKBACK_S; ts <= end; ts += STEP) {
    const frozen = inside(ts, ctx.freezeFrom, ctx.freezeTo);
    const m = frozen ? ctx.freezeFrom : ts;
    const mcb: Bit = inside(ts, ctx.tripFrom, ctx.tripTo) ? 0 : 1;
    const t = ([1, 2, 3] as const).map((n) => demoTemp(n, m));
    for (let i = 0; i < 3; i++) relay[i] = t[i] >= FAN_ON_C ? 1 : t[i] < FAN_OFF_C ? 0 : relay[i];
    const cur = {
      ts, ts_wib: '', t1: t[0], t2: t[1], t3: t[2], k1: relay[0], k2: relay[1], k3: relay[2], mcb, pzem_alarm: null,
    } as unknown as Reading;
    // Compare cheaply first; only build the timestamp text when something happens.
    cur.ts_wib = formatWib(ts);
    if (prev) {
      const res = deriveEvents(prev, cur, state);
      state = res.state;
      out.push(...res.events);
    } else {
      state = deriveEvents(null, cur, null).state;
    }
    prev = cur;
  }
  out.reverse();
  eventCache = { key, events: out };
  return out;
}

// ---------- Envelopes ----------

function ok<T>(data: T, now: number): ApiSuccess<T> {
  return { ok: true, data, meta: { schema_version: SCHEMA_VERSION, server_ts: now, cached: false } };
}

export function demoLatest(now: number): ApiSuccess<LatestData> {
  const ctx = demoContext(now);
  const ts = Math.floor((now - 2) / STEP) * STEP;
  return ok({ reading: demoReading(ts, ctx), age_s: now - (ts + 1), events: demoAllEvents(now).slice(0, 20) }, now);
}

function tooLarge(now: number, rows: number): RouteError {
  return errorEnvelope('RANGE_TOO_LARGE', `perkiraan ${rows} baris melebihi ${MAX_RANGE_ROWS}`, false, now);
}

function demoRangeData(from: number, to: number, resolution: RangeParams['resolution'], now: number): RangeData | RouteError {
  const ctx = demoContext(now);
  const res = resolveResolution(resolution, from, to);
  const bucketS = DOWNSAMPLE_BUCKET_S[res];
  const aligned = alignRange(from, to, bucketS);
  const rows = bucketS === 0 ? Math.ceil((aligned.to - aligned.from) / STEP) : (aligned.to - aligned.from) / bucketS;
  if (rows > MAX_RANGE_ROWS) return tooLarge(now, rows);
  const upto = Math.min(aligned.to, now); // no data in the future
  if (res === 'raw') {
    const list: Reading[] = [];
    for (let ts = Math.ceil(aligned.from / STEP) * STEP; ts < upto; ts += STEP) list.push(demoReading(ts, ctx));
    return { resolution: 'raw', from: aligned.from, to: aligned.to, rows: list };
  }
  const list = bucketRows(aligned.from, Math.max(aligned.from, Math.ceil(upto / bucketS) * bucketS), bucketS, ctx)
    .filter((r) => r.ts < upto);
  return { resolution: res, from: aligned.from, to: aligned.to, rows: list } as RangeData;
}

export function demoRangeResponse(p: RangeParams, now: number): ApiSuccess<RangeData> | RouteError {
  const d = demoRangeData(p.from, p.to, p.resolution, now);
  return 'rows' in d ? ok(d, now) : d;
}

export function demoEventsResponse(p: EventsParams, now: number): ApiSuccess<EventsData> {
  const to = p.to ?? now;
  const from = p.from ?? to - 86400;
  const limit = Math.min(p.limit ?? DEFAULT_EVENT_LIMIT, MAX_EVENT_LIMIT);
  const events = demoAllEvents(now).filter((e) => e.ts >= from && e.ts < to).slice(0, limit);
  return ok({ from, to, events }, now);
}

export function demoExportResponse(p: ExportParams, now: number): ApiSuccess<ExportCsvData> | RouteError {
  if (p.kind === 'events') {
    const events = demoAllEvents(now).filter((e) => e.ts >= p.from && e.ts < p.to).reverse();
    const rows = events.map((e) => ({ ...e, received_at: e.ts + 1 }));
    return ok({ kind: 'events', filename: exportFilename('events', p.from, p.to), rows: rows.length, csv: eventsCsv(rows) }, now);
  }
  const d = demoRangeData(p.from, p.to, p.resolution, now);
  if (!('rows' in d)) return d;
  const csv =
    d.resolution === 'raw'
      ? readingsCsv((d.rows as Reading[]).map((r) => ({ ...r, received_at: r.ts + 1 })))
      : readings1mCsv(d.rows);
  return ok({ kind: 'readings', filename: exportFilename('readings', p.from, p.to), rows: d.rows.length, csv }, now);
}
