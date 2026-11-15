// Local mock of the Apps Script Web App API (docs/data-contract.md, section API Apps Script).
// Same request and response shapes as the real script: always HTTP 200 with { ok, data | error, meta }.
// Usage: node mock-appsscript.js   (env: see .env.example, section mock)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  createValidator,
  dedupKey,
  sanitizeCell,
  unsanitizeCell,
  alignRange,
  SCHEMA_VERSION,
  EVENT_TYPES,
  EVENT_SEVERITY,
  DOWNSAMPLE_VALUES,
  DOWNSAMPLE_BUCKET_S,
  MAX_POST_BODY_BYTES,
  MAX_POST_READINGS,
  MAX_POST_EVENTS,
  TS_MAX_FUTURE_S,
} from 'energy-monitor-contract';
import { writeFileAtomicSync } from './src/queue.js';

export const DEV_TOKEN = 'local-dev-token-not-a-secret-0000000000';
const DEVICE_ID_PATTERN = /^[a-z][a-z0-9-]{2,31}$/;
const MAX_RANGE_POINTS = 6000;
const MAX_CSV_ROWS = 50000;
const MAX_REJECTED_ITEMS = 50;
const POST_BODY_KEYS = new Set(['token', 'readings', 'events']);
const FAIL_MODES = ['lock', 'internal', 'http500', 'html', 'drop', 'after_write'];

class ApiError extends Error {
  constructor(code, message, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

const round = (x, d) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);
const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

export function resolveDownsample(ds, spanS) {
  if (ds !== 'auto') return ds;
  if (spanS <= 2 * 3600) return 'raw';
  if (spanS <= 2 * 86400) return '1m';
  if (spanS <= 14 * 86400) return '15m';
  return '1h';
}

function roundPoint(p) {
  return {
    ts: p.ts,
    n: p.n,
    utility: { v: round(p.utility.v, 3), i: round(p.utility.i, 3), p: round(p.utility.p, 2) },
    battery: { v: round(p.battery.v, 3), i: round(p.battery.i, 3), p: round(p.battery.p, 2) },
    load_p: round(p.load_p, 2),
    soc_pct: round(p.soc_pct, 1),
    energy_wh_remaining: round(p.energy_wh_remaining, 2),
    runtime_min_est: round(p.runtime_min_est, 1),
    active_source: p.active_source,
    load_level: p.load_level,
    alarms: { ...p.alarms },
    rssi: Math.round(p.rssi),
  };
}

/** Aggregates readings (sorted by ts ascending) into points per contract rules. bucketS 0 = raw. */
export function aggregate(readings, bucketS) {
  if (bucketS === 0) return readings.map((r) => roundPoint({ ...r, n: 1 }));
  const buckets = new Map();
  for (const r of readings) {
    const start = Math.floor(r.ts / bucketS) * bucketS;
    if (!buckets.has(start)) buckets.set(start, []);
    buckets.get(start).push(r);
  }
  const points = [];
  for (const [start, rs] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    const avg = (f) => mean(rs.map(f));
    const runtimes = rs.map((r) => r.runtime_min_est).filter((v) => v !== null);
    const last = rs.reduce((a, b) => (b.ts >= a.ts ? b : a));
    points.push(
      roundPoint({
        ts: start,
        n: rs.length,
        utility: { v: avg((r) => r.utility.v), i: avg((r) => r.utility.i), p: avg((r) => r.utility.p) },
        battery: { v: avg((r) => r.battery.v), i: avg((r) => r.battery.i), p: avg((r) => r.battery.p) },
        load_p: avg((r) => r.load_p),
        soc_pct: avg((r) => r.soc_pct),
        energy_wh_remaining: avg((r) => r.energy_wh_remaining),
        runtime_min_est: runtimes.length ? mean(runtimes) : null,
        active_source: last.active_source,
        load_level: Math.max(...rs.map((r) => r.load_level)),
        alarms: {
          utility_down: rs.some((r) => r.alarms.utility_down),
          battery_low: rs.some((r) => r.alarms.battery_low),
          battery_critical: rs.some((r) => r.alarms.battery_critical),
        },
        rssi: avg((r) => r.rssi),
      }),
    );
  }
  return points;
}

// CSV helpers (RFC 4180, CRLF, formula injection guard on text cells).
function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  const s = String(sanitizeCell(unsanitizeCell(String(v))));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(header, rows) {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export const timeUtc = (ts) => new Date(ts * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
export const timeWib = (ts) => new Date((ts + 7 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
const fileStamp = (ts) => {
  const s = new Date(ts * 1000).toISOString();
  return `${s.slice(0, 4)}${s.slice(5, 7)}${s.slice(8, 10)}T${s.slice(11, 13)}${s.slice(14, 16)}Z`;
};

export const READINGS_CSV_COLUMNS = [
  'ts', 'time_utc', 'time_wib', 'device_id', 'n', 'utility_v', 'utility_i', 'utility_p', 'battery_v', 'battery_i',
  'battery_p', 'load_p', 'active_source', 'load_level', 'soc_pct', 'energy_wh_remaining', 'runtime_min_est',
  'alarm_utility_down', 'alarm_battery_low', 'alarm_battery_critical', 'rssi',
];
export const EVENTS_CSV_COLUMNS = [
  'ts', 'time_utc', 'time_wib', 'device_id', 'boot_id', 'seq', 'type', 'severity', 'detail', 'utility_v',
  'battery_v', 'battery_i', 'load_p', 'soc_pct', 'active_source',
];

function parseIntParam(params, name, def) {
  const raw = params.get(name);
  if (raw === null || raw === '') return def;
  if (!/^-?\d+$/.test(raw)) throw new ApiError('INVALID_PARAM', `${name} harus integer epoch detik`);
  return Number(raw);
}

export function createMockAppsScript({
  tokens = [DEV_TOKEN],
  dataDir = null,
  failRate = 0,
  failMode = 'lock',
  failScope = 'post',
  redirect = false,
  random = Math.random,
  nowMs = Date.now,
  rawRetentionDays = 3,
  aggRetentionDays = 120,
  log = () => {},
} = {}) {
  const validator = createValidator();
  const store = { readings: [], events: [] }; // { reading, received_at } / { event, severity, received_at }
  const keys = new Set();
  const redirectResults = new Map();
  let forcedFailures = []; // queue of modes injected by tests
  const counters = { post: 0, get: 0, failures: 0 };

  const readingsFile = dataDir && path.join(dataDir, 'readings.json');
  const eventsFile = dataDir && path.join(dataDir, 'events.json');
  if (dataDir) {
    for (const [file, name] of [[readingsFile, 'readings'], [eventsFile, 'events']]) {
      if (fs.existsSync(file)) store[name] = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    for (const r of store.readings) keys.add(dedupKey('telemetry', r.reading));
    for (const e of store.events) keys.add(dedupKey('event', e.event));
  }
  function persist() {
    if (!dataDir) return;
    writeFileAtomicSync(readingsFile, JSON.stringify(store.readings));
    writeFileAtomicSync(eventsFile, JSON.stringify(store.events));
  }

  const nowS = () => Math.floor(nowMs() / 1000);
  const meta = () => ({ schema_version: SCHEMA_VERSION, server_ts: nowS(), cached: false });
  const okBody = (data) => ({ ok: true, data, meta: meta() });
  const errBody = (code, message, retryable = false) => ({ ok: false, error: { code, message, retryable }, meta: meta() });

  function pickFailure() {
    if (forcedFailures.length) return forcedFailures.shift();
    if (failRate > 0 && random() < failRate) {
      return failMode === 'mix' ? FAIL_MODES[Math.floor(random() * FAIL_MODES.length)] : failMode;
    }
    return null;
  }

  function checkToken(token) {
    if (typeof token !== 'string' || !tokens.includes(token)) throw new ApiError('UNAUTHORIZED', 'token tidak ada atau salah');
  }

  function defaultDevice() {
    let best = null;
    for (const r of store.readings) if (!best || r.reading.ts >= best.reading.ts) best = r;
    return best ? best.reading.device_id : null;
  }

  function deviceParam(params) {
    const d = params.get('device_id');
    if (d === null || d === '') return undefined;
    if (!DEVICE_ID_PATTERN.test(d)) throw new ApiError('INVALID_PARAM', 'device_id tidak valid');
    return d;
  }

  function typesParam(params) {
    const raw = params.get('type');
    if (raw === null || raw === '') return null;
    const list = raw.split(',').map((s) => s.trim());
    for (const t of list) if (!EVENT_TYPES.includes(t)) throw new ApiError('INVALID_PARAM', `type tidak dikenal: ${t}`);
    return new Set(list);
  }

  function rangeParams(params, defaultSpan) {
    const to = parseIntParam(params, 'to', nowS());
    const from = parseIntParam(params, 'from', to - defaultSpan);
    if (from >= to) throw new ApiError('INVALID_PARAM', 'from harus lebih kecil dari to');
    const ds = params.get('downsample') ?? 'auto';
    if (!DOWNSAMPLE_VALUES.includes(ds)) throw new ApiError('INVALID_PARAM', `downsample tidak dikenal: ${ds}`);
    return { from, to, ds };
  }

  function computeRange(params, defaultSpan, maxPoints) {
    const deviceId = deviceParam(params) ?? defaultDevice();
    const req = rangeParams(params, defaultSpan);
    // Resolution from the requested span, then widen to whole buckets on the UTC grid.
    const downsample = resolveDownsample(req.ds, req.to - req.from);
    const bucketS = DOWNSAMPLE_BUCKET_S[downsample];
    const { from, to } = alignRange(req.from, req.to, bucketS);
    // Retention: raw rows kept RAW_RETENTION_DAYS, bucketed data AGG_RETENTION_DAYS (older is archived).
    const days = bucketS === 0 ? rawRetentionDays : aggRetentionDays;
    const availableFrom = Math.floor((nowS() - days * 86400) / 60) * 60;
    const readings = deviceId === null ? [] : store.readings
      .map((r) => r.reading)
      .filter((r) => r.device_id === deviceId && r.ts >= from && r.ts < to && r.ts >= availableFrom)
      .sort((a, b) => a.ts - b.ts || a.seq - b.seq);
    const count = bucketS === 0 ? readings.length : (to - from) / bucketS;
    if (count > maxPoints) throw new ApiError('RANGE_TOO_LARGE', `jumlah titik ${count} melebihi ${maxPoints}`);
    const result = { device_id: deviceId, from, to, downsample, bucket_s: bucketS, points: aggregate(readings, bucketS) };
    if (from < availableFrom) result.available_from = availableFrom;
    return result;
  }

  function filterEvents(params) {
    const deviceId = deviceParam(params);
    const from = parseIntParam(params, 'from', null);
    const to = parseIntParam(params, 'to', null);
    if (from !== null && to !== null && from >= to) throw new ApiError('INVALID_PARAM', 'from harus lebih kecil dari to');
    const types = typesParam(params);
    return store.events.filter(
      (e) =>
        (!deviceId || e.event.device_id === deviceId) &&
        (from === null || e.event.ts >= from) &&
        (to === null || e.event.ts < to) &&
        (!types || types.has(e.event.type)),
    );
  }

  const storedEvent = (e) => ({ ...e.event, detail: unsanitizeCell(e.event.detail), severity: e.severity, received_at: e.received_at });

  const actions = {
    latest(params) {
      const deviceId = deviceParam(params) ?? defaultDevice();
      let best = null;
      for (const r of store.readings) {
        if (r.reading.device_id === deviceId && (!best || r.reading.ts >= best.reading.ts)) best = r;
      }
      return { reading: best ? best.reading : null, received_at: best ? best.received_at : null };
    },
    range(params) {
      return computeRange(params, 3600, MAX_RANGE_POINTS);
    },
    events(params) {
      const limit = parseIntParam(params, 'limit', 100);
      if (limit < 1 || limit > 500) throw new ApiError('INVALID_PARAM', 'limit harus 1 sampai 500');
      const matched = filterEvents(params).sort((a, b) => b.event.ts - a.event.ts || b.event.seq - a.event.seq);
      return { events: matched.slice(0, limit).map(storedEvent), has_more: matched.length > limit };
    },
    export_csv(params) {
      const kind = params.get('kind') ?? 'readings';
      if (kind !== 'readings' && kind !== 'events') throw new ApiError('INVALID_PARAM', 'kind harus readings atau events');
      if (kind === 'readings') {
        const r = computeRange(params, 86400, Infinity);
        if (r.points.length > MAX_CSV_ROWS) throw new ApiError('RANGE_TOO_LARGE', `baris ${r.points.length} melebihi ${MAX_CSV_ROWS}`);
        // CSV carries no retention marker (rows that exist only).
        const rows = r.points.map((p) => [
          p.ts, timeUtc(p.ts), timeWib(p.ts), r.device_id, p.n, p.utility.v, p.utility.i, p.utility.p,
          p.battery.v, p.battery.i, p.battery.p, p.load_p, p.active_source, p.load_level, p.soc_pct,
          p.energy_wh_remaining, p.runtime_min_est, p.alarms.utility_down, p.alarms.battery_low,
          p.alarms.battery_critical, p.rssi,
        ]);
        return {
          filename: `energy-readings-${r.device_id ?? 'all'}-${fileStamp(r.from)}-${fileStamp(r.to)}.csv`,
          content_type: 'text/csv',
          rows: rows.length,
          csv: toCsv(READINGS_CSV_COLUMNS, rows),
        };
      }
      const to = parseIntParam(params, 'to', nowS());
      const from = parseIntParam(params, 'from', to - 86400);
      if (from >= to) throw new ApiError('INVALID_PARAM', 'from harus lebih kecil dari to');
      const p2 = new URLSearchParams(params);
      p2.set('from', String(from));
      p2.set('to', String(to));
      const evs = filterEvents(p2).sort((a, b) => a.event.ts - b.event.ts || a.event.seq - b.event.seq);
      if (evs.length > MAX_CSV_ROWS) throw new ApiError('RANGE_TOO_LARGE', `baris ${evs.length} melebihi ${MAX_CSV_ROWS}`);
      const rows = evs.map(({ event: e, severity }) => [
        e.ts, timeUtc(e.ts), timeWib(e.ts), e.device_id, e.boot_id, e.seq, e.type, severity, unsanitizeCell(e.detail),
        e.snapshot.utility_v, e.snapshot.battery_v, e.snapshot.battery_i, e.snapshot.load_p, e.snapshot.soc_pct,
        e.snapshot.active_source,
      ]);
      const dev = deviceParam(params) ?? 'all';
      return {
        filename: `energy-events-${dev}-${fileStamp(from)}-${fileStamp(to)}.csv`,
        content_type: 'text/csv',
        rows: rows.length,
        csv: toCsv(EVENTS_CSV_COLUMNS, rows),
      };
    },
  };

  function doGet(params) {
    checkToken(params.get('token'));
    const action = params.get('action');
    if (!action || !Object.hasOwn(actions, action)) throw new ApiError('INVALID_ACTION', `action tidak dikenal: ${action ?? ''}`);
    deviceParam(params);
    return actions[action](params);
  }

  function doPost(text) {
    if (!text) throw new ApiError('BAD_REQUEST', 'body kosong');
    if (Buffer.byteLength(text, 'utf8') > MAX_POST_BODY_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', 'body melebihi 512 KB');
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError('BAD_REQUEST', 'body bukan JSON');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('BAD_REQUEST', 'body harus objek JSON');
    checkToken(body.token);
    if (!Array.isArray(body.readings) || !Array.isArray(body.events)) {
      throw new ApiError('BAD_REQUEST', 'readings dan events wajib berupa array');
    }
    const extra = Object.keys(body).filter((k) => !POST_BODY_KEYS.has(k));
    if (extra.length) throw new ApiError('BAD_REQUEST', `properti tidak dikenal: ${extra.join(', ')}`);
    if (body.readings.length > MAX_POST_READINGS || body.events.length > MAX_POST_EVENTS) {
      throw new ApiError('PAYLOAD_TOO_LARGE', `maksimal ${MAX_POST_READINGS} readings dan ${MAX_POST_EVENTS} events`);
    }
    const now = nowS();
    const rejected = [];
    const result = {};
    for (const [field, kind, keyKind] of [['readings', 'telemetry', 'telemetry'], ['events', 'event', 'event']]) {
      const counts = { received: body[field].length, accepted: 0, duplicate: 0, rejected: 0 };
      body[field].forEach((item, index) => {
        const v = validator.validate(kind, item, { checkTs: false });
        let code = v.ok ? null : v.code;
        let message = v.ok ? '' : v.message;
        if (!code && item.ts > now + TS_MAX_FUTURE_S) {
          code = 'TS_IN_FUTURE';
          message = `ts ${item.ts} lebih dari ${TS_MAX_FUTURE_S} detik di depan server`;
        }
        if (code) {
          counts.rejected += 1;
          rejected.push({ kind: field === 'readings' ? 'reading' : 'event', index, code, message: message.slice(0, 200) });
          return;
        }
        const key = dedupKey(keyKind, item);
        if (keys.has(key)) {
          counts.duplicate += 1;
          return;
        }
        keys.add(key);
        counts.accepted += 1;
        if (kind === 'telemetry') store.readings.push({ reading: item, received_at: now });
        else store.events.push({ event: { ...item, detail: sanitizeCell(item.detail) }, severity: EVENT_SEVERITY[item.type], received_at: now });
      });
      result[field] = counts;
    }
    result.rejected_items = rejected.slice(0, MAX_REJECTED_ITEMS);
    persist();
    return result;
  }

  function sendJson(res, obj) {
    const text = JSON.stringify(obj);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  }

  function run(fn) {
    try {
      return okBody(fn());
    } catch (e) {
      if (e instanceof ApiError) return errBody(e.code, e.message, e.retryable);
      log(`internal error: ${e.stack ?? e.message}`);
      return errBody('INTERNAL', 'error tak terduga', true);
    }
  }

  // Returns true when the failure fully handled the response.
  function applyFailure(mode, res) {
    counters.failures += 1;
    switch (mode) {
      case 'lock':
        sendJson(res, errBody('LOCK_TIMEOUT', 'tidak dapat lock dalam 10 detik', true));
        return true;
      case 'internal':
        sendJson(res, errBody('INTERNAL', 'error tak terduga', true));
        return true;
      case 'http500':
        res.writeHead(500, { 'content-type': 'text/html' });
        res.end('<html><body>Internal Server Error</body></html>');
        return true;
      case 'html':
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<!DOCTYPE html><html><body>Google Apps Script error page</body></html>');
        return true;
      case 'drop':
        res.socket.destroy();
        return true;
      default:
        return false; // after_write: handled by caller
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock.local');
    if (req.method === 'GET' && url.pathname === '/echo') {
      const id = url.searchParams.get('id');
      const body = redirectResults.get(id);
      redirectResults.delete(id);
      if (!body) {
        res.writeHead(404, { 'content-type': 'text/html' });
        return res.end('<html>not found</html>');
      }
      return sendJson(res, body);
    }
    if (req.method === 'GET') {
      counters.get += 1;
      const failure = failScope === 'all' ? pickFailure() : null;
      if (failure && applyFailure(failure, res)) return;
      const body = run(() => doGet(url.searchParams));
      log(`GET action=${url.searchParams.get('action')} ok=${body.ok}${body.ok ? '' : ` code=${body.error.code}`}`);
      return sendJson(res, body);
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      return res.end();
    }
    counters.post += 1;
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_POST_BODY_BYTES + 1) chunks.push(c);
    });
    req.on('end', () => {
      const failure = pickFailure();
      if (failure && applyFailure(failure, res)) {
        log(`POST injected failure mode=${failure}`);
        return;
      }
      const text = size > MAX_POST_BODY_BYTES ? 'x'.repeat(MAX_POST_BODY_BYTES + 1) : Buffer.concat(chunks).toString('utf8');
      const body = run(() => doPost(text));
      if (failure === 'after_write') {
        // Data stored, response lost: the client must retry and get duplicates counted.
        log('POST injected failure mode=after_write (stored, response dropped)');
        res.socket.destroy();
        return;
      }
      log(
        body.ok
          ? `POST readings=${JSON.stringify(body.data.readings)} events=${JSON.stringify(body.data.events)}`
          : `POST error code=${body.error.code}`,
      );
      if (redirect) {
        // Real Apps Script answers with 302 to script.googleusercontent.com; emulate it.
        const id = randomUUID();
        redirectResults.set(id, body);
        res.writeHead(302, { location: `/echo?id=${id}` });
        return res.end();
      }
      sendJson(res, body);
    });
  });

  return {
    server,
    store,
    counters,
    /** Forces the next n POSTs (or GETs with failScope=all) to fail with the given mode. */
    failNext(n, mode = 'lock') {
      forcedFailures.push(...Array(n).fill(mode));
    },
    listen(port = 8787, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server.address().port));
      });
    },
    close() {
      server.closeAllConnections?.();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  const tokens = (env.MOCK_TOKENS || DEV_TOKEN).split(',').map((s) => s.trim()).filter(Boolean);
  const failMode = env.MOCK_FAIL_MODE || 'lock';
  if (failMode !== 'mix' && !FAIL_MODES.includes(failMode)) {
    console.error(`MOCK_FAIL_MODE must be one of ${[...FAIL_MODES, 'mix'].join(', ')}`);
    process.exit(2);
  }
  const mock = createMockAppsScript({
    tokens,
    dataDir: env.MOCK_DATA_DIR || './data/mock',
    failRate: Number(env.MOCK_FAIL_RATE || 0),
    failMode,
    failScope: env.MOCK_FAIL_SCOPE === 'all' ? 'all' : 'post',
    redirect: /^(1|true)$/i.test(env.MOCK_REDIRECT ?? ''),
    log: (m) => console.log(`${new Date().toISOString()} [mock] ${m}`),
  });
  const port = await mock.listen(Number(env.MOCK_PORT || 8787), env.MOCK_HOST || '127.0.0.1');
  console.log(`[mock] Apps Script mock at http://${env.MOCK_HOST || '127.0.0.1'}:${port}/exec`);
  console.log(`[mock] data dir ${path.resolve(env.MOCK_DATA_DIR || './data/mock')}, fail rate ${env.MOCK_FAIL_RATE || 0} (${failMode})`);
  if (!env.MOCK_TOKENS) console.log(`[mock] using default dev token (not a secret): ${DEV_TOKEN}`);
  const stop = async () => {
    await mock.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
