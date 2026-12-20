// Tiruan Apps Script v2 untuk pengembangan lokal (docs/data-contract.md, bagian API Apps Script).
// In-memory, memakai fungsi kontrak agar perilakunya sama dengan Apps Script asli.
// Selalu HTTP 200 dengan amplop { ok, data | error, meta }.
// Pakai: node mock-appsscript.js   (env: lihat .env.example, bagian mock)
import http from 'node:http';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  SCHEMA_VERSION, DOWNSAMPLE_VALUES, DOWNSAMPLE_BUCKET_S, MAX_POST_BODY_BYTES, MAX_RANGE_S, MAX_RANGE_ROWS,
  DEFAULT_EVENT_LIMIT, MAX_EVENT_LIMIT, READING_COLUMNS, READING_1M_COLUMNS, EVENT_COLUMNS, API_ERROR_RETRYABLE,
  normalizePostBody, deriveEvents, resolveResolution, alignRange, formatWib, dedupKey, sanitizeCell, unsanitizeCell,
} from 'energy-monitor-contract/core';

export const DEV_TOKEN = 'local-dev-token-not-a-secret-0000000000';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const nowSec = () => Math.floor(Date.now() / 1000);
const round = (x, d = 3) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);
const nonNull = (a) => a.filter((x) => x !== null && x !== undefined);
const avg = (a) => (a.length ? round(a.reduce((x, y) => x + y, 0) / a.length) : null);
const min = (a) => (a.length ? Math.min(...a) : null);
const max = (a) => (a.length ? Math.max(...a) : null);

/** Agregasi Reading (atau baris 1m) ke satu baris bucket. */
function aggregateReadings(rs, bucketTs) {
  const col = (k) => nonNull(rs.map((r) => r[k]));
  const last = rs[rs.length - 1];
  const row = {
    ts: bucketTs, ts_wib: formatWib(bucketTs), count: rs.length,
    v_avg: avg(col('v')), i_avg: avg(col('i')), p_avg: avg(col('p')), e_wh_last: last.e_wh,
    f_avg: avg(col('f')), pf_avg: avg(col('pf')), pzem_alarm_max: max(col('pzem_alarm')),
  };
  for (const n of [1, 2, 3]) {
    row[`t${n}_avg`] = avg(col(`t${n}`)); row[`t${n}_min`] = min(col(`t${n}`)); row[`t${n}_max`] = max(col(`t${n}`));
    row[`h${n}_avg`] = avg(col(`h${n}`));
  }
  for (const n of [1, 2, 3]) row[`k${n}_last`] = last[`k${n}`];
  row.mcb_last = last.mcb;
  row.mcb_min = min(col('mcb'));
  for (const n of [1, 2, 3]) row[`fan${n}_last`] = last[`fan${n}`];
  return row;
}

/** Gabungkan baris 1m ke bucket lebih besar (rata-rata berbobot count). */
function mergeRows1m(rows, bucketTs) {
  const wavg = (k) => {
    const pairs = rows.filter((r) => r[k] !== null);
    const w = pairs.reduce((s, r) => s + r.count, 0);
    return w ? round(pairs.reduce((s, r) => s + r[k] * r.count, 0) / w) : null;
  };
  const last = rows[rows.length - 1];
  const out = { ts: bucketTs, ts_wib: formatWib(bucketTs), count: rows.reduce((s, r) => s + r.count, 0) };
  for (const c of READING_1M_COLUMNS) {
    if (c in out) continue;
    if (c.endsWith('_avg')) out[c] = wavg(c);
    else if (c.endsWith('_min')) out[c] = min(nonNull(rows.map((r) => r[c])));
    else if (c.endsWith('_max') || c === 'pzem_alarm_max') out[c] = max(nonNull(rows.map((r) => r[c])));
    else out[c] = last[c]; // *_last dan e_wh_last
  }
  return out;
}

/** Penyimpanan in-memory yang meniru sheet readings, readings_1m, events. */
export function createStore() {
  const readings = []; // urut naik menurut ts
  const byTsWib = new Set();
  const minutes = new Map(); // menit -> Reading[]
  const rows1mCache = new Map();
  const events = []; // urut sisip
  const eventKeys = new Set();
  let eventState = null;
  return { readings, byTsWib, minutes, rows1mCache, events, eventKeys, get eventState() { return eventState; }, set eventState(s) { eventState = s; } };
}

function insertReading(store, stored) {
  const { readings } = store;
  let i = readings.length;
  while (i > 0 && readings[i - 1].ts > stored.ts) i--;
  readings.splice(i, 0, stored);
  store.byTsWib.add(dedupKey(stored));
  const m = Math.floor(stored.ts / 60) * 60;
  const arr = store.minutes.get(m) ?? [];
  arr.push(stored);
  arr.sort((a, b) => a.ts - b.ts);
  store.minutes.set(m, arr);
  store.rows1mCache.delete(m);
}

function rows1m(store, fromTs, toTs) {
  const keys = [...store.minutes.keys()].filter((m) => m >= fromTs && m < toTs).sort((a, b) => a - b);
  return keys.map((m) => {
    if (!store.rows1mCache.has(m)) store.rows1mCache.set(m, aggregateReadings(store.minutes.get(m), m));
    return store.rows1mCache.get(m);
  });
}

/** POST: persis aturan docs/data-contract.md. */
export function processPost(store, body, nowS = nowSec()) {
  const norm = normalizePostBody(body, { nowS });
  if (!norm.ok) throw new ApiError('BAD_REQUEST', norm.errors.map((e) => e.message).join('; '));
  let duplicates = 0;
  const rejected = [];
  const accepted = [];
  norm.results.forEach((r, index) => {
    if (!r.ok) {
      rejected.push({ index, code: r.code, errors: r.errors.map((e) => `${e.path} ${e.message}`) });
      return;
    }
    if (store.byTsWib.has(dedupKey(r.reading)) || accepted.some((a) => dedupKey(a) === dedupKey(r.reading))) duplicates++;
    else accepted.push(r.reading);
  });
  accepted.sort((a, b) => a.ts - b.ts);
  for (const reading of accepted) {
    const last = store.readings.at(-1) ?? null;
    const stored = { ...reading, received_at: nowS };
    if (!last || reading.ts >= last.ts) {
      const d = deriveEvents(last, reading, store.eventState);
      store.eventState = d.state;
      for (const e of d.events) {
        const key = `${e.ts_wib}|${e.type}|${e.room}`;
        if (store.eventKeys.has(key)) continue;
        store.eventKeys.add(key);
        store.events.push({ ...e, received_at: nowS });
      }
    }
    insertReading(store, stored);
  }
  return { accepted: accepted.length, duplicates, rejected };
}

function intParam(q, name, { required = false } = {}) {
  const raw = q.get(name);
  if (raw === null || raw === '') {
    if (required) throw new ApiError('INVALID_PARAM', `parameter ${name} wajib`);
    return null;
  }
  if (!/^\d+$/.test(raw)) throw new ApiError('INVALID_PARAM', `parameter ${name} harus bilangan bulat epoch detik`);
  return Number(raw);
}

function readRange(store, q, { required }) {
  let from = intParam(q, 'from', { required });
  let to = intParam(q, 'to', { required });
  return { from, to };
}

function selectReadings(store, q, from, to) {
  const reqRes = q.get('resolution') ?? 'auto';
  if (!DOWNSAMPLE_VALUES.includes(reqRes)) throw new ApiError('INVALID_PARAM', `resolution harus salah satu dari ${DOWNSAMPLE_VALUES.join(', ')}`);
  const resolution = resolveResolution(reqRes, from, to);
  const bucketS = DOWNSAMPLE_BUCKET_S[resolution];
  const al = alignRange(from, to, bucketS);
  let rows;
  if (resolution === 'raw') {
    rows = store.readings.filter((r) => r.ts >= al.from && r.ts < al.to);
  } else {
    const base = rows1m(store, al.from, al.to);
    if (bucketS === 60) rows = base;
    else {
      const groups = new Map();
      for (const r of base) {
        const b = Math.floor(r.ts / bucketS) * bucketS;
        (groups.get(b) ?? groups.set(b, []).get(b)).push(r);
      }
      rows = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([b, rs]) => mergeRows1m(rs, b));
    }
  }
  if (rows.length > MAX_RANGE_ROWS) throw new ApiError('RANGE_TOO_LARGE', `hasil melebihi ${MAX_RANGE_ROWS} baris, pakai resolusi lebih kasar`);
  return { resolution, from: al.from, to: al.to, rows };
}

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  const s = String(sanitizeCell(v));
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const toCsv = (cols, rows) => [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
const ymd = (ts) => formatWib(ts).slice(0, 10).replaceAll('-', '');

/** GET: action latest | range | events | export_csv. q = URLSearchParams. */
export function processGet(store, q, nowS = nowSec()) {
  const action = q.get('action');
  switch (action) {
    case 'latest': {
      const reading = store.readings.at(-1) ?? null;
      return {
        reading: reading ? stripReceived(reading) : null,
        age_s: reading ? Math.max(0, nowS - reading.received_at) : null,
        events: [...store.events].reverse().slice(0, 20),
      };
    }
    case 'range': {
      const { from, to } = readRange(store, q, { required: true });
      checkSpan(from, to);
      const r = selectReadings(store, q, from, to);
      return { resolution: r.resolution, from: r.from, to: r.to, rows: r.resolution === 'raw' ? r.rows.map(stripReceived) : r.rows };
    }
    case 'events': {
      let { from, to } = readRange(store, q, { required: false });
      to ??= nowS;
      from ??= to - 86400;
      checkSpan(from, to);
      let limit = DEFAULT_EVENT_LIMIT;
      if (q.get('limit') !== null) {
        limit = intParam(q, 'limit');
        if (!limit || limit < 1) throw new ApiError('INVALID_PARAM', 'limit harus bilangan bulat >= 1');
        limit = Math.min(limit, MAX_EVENT_LIMIT);
      }
      const evs = [...store.events].reverse().filter((e) => e.ts >= from && e.ts < to).sort((a, b) => b.ts - a.ts).slice(0, limit);
      return { from, to, events: evs };
    }
    case 'export_csv': {
      const { from, to } = readRange(store, q, { required: true });
      checkSpan(from, to);
      const kind = q.get('kind') ?? 'readings';
      if (!['readings', 'events'].includes(kind)) throw new ApiError('INVALID_PARAM', 'kind harus readings atau events');
      let rows, cols;
      if (kind === 'events') {
        rows = store.events.filter((e) => e.ts >= from && e.ts < to).sort((a, b) => a.ts - b.ts);
        cols = EVENT_COLUMNS;
      } else {
        const r = selectReadings(store, q, from, to);
        rows = r.rows;
        cols = r.resolution === 'raw' ? READING_COLUMNS : READING_1M_COLUMNS;
      }
      return { kind, filename: `${kind}_${ymd(from)}_${ymd(to)}.csv`, rows: rows.length, csv: toCsv(cols, rows) };
    }
    default:
      throw new ApiError('INVALID_ACTION', `action tidak dikenal: ${action ?? '(kosong)'}`);
  }
}

function checkSpan(from, to) {
  if (from >= to) throw new ApiError('INVALID_PARAM', 'from harus lebih kecil dari to');
  if (to - from > MAX_RANGE_S) throw new ApiError('RANGE_TOO_LARGE', 'rentang melebihi 90 hari');
}
// Reading di API tidak memuat received_at; kolomnya hanya ada di sheet.
function stripReceived(r) {
  const { received_at, ...rest } = r;
  return { ...rest, extra: unsanitizeCell(r.extra) };
}

const meta = (nowS) => ({ schema_version: SCHEMA_VERSION, server_ts: nowS, cached: false });
const okBody = (data, nowS) => ({ ok: true, data, meta: meta(nowS) });
const errBody = (code, message, nowS) => ({
  ok: false, error: { code, message, retryable: API_ERROR_RETRYABLE[code] ?? false }, meta: meta(nowS),
});

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new ApiError('PAYLOAD_TOO_LARGE', 'body melebihi 1 MiB')); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Buat server mock. Opsi: tokens (array), now (fungsi epoch detik, untuk tes), store.
 * Mengembalikan { server, store, listen(port, host), close() }.
 */
export function createMockServer({ tokens = [DEV_TOKEN], now = nowSec, store = createStore() } = {}) {
  const server = http.createServer(async (req, res) => {
    const nowS = now();
    let status = 200;
    let payload;
    try {
      const url = new URL(req.url, 'http://mock');
      const token = url.searchParams.get('token');
      if (!token || !tokens.includes(token)) throw new ApiError('UNAUTHORIZED', 'token salah atau tidak ada');
      if (req.method === 'POST') {
        const text = await readBody(req, MAX_POST_BODY_BYTES);
        let body;
        try { body = JSON.parse(text); } catch { throw new ApiError('BAD_REQUEST', 'body bukan JSON valid'); }
        payload = okBody(processPost(store, body, nowS), nowS);
      } else if (req.method === 'GET') {
        payload = okBody(processGet(store, url.searchParams, nowS), nowS);
      } else throw new ApiError('BAD_REQUEST', `metode ${req.method} tidak didukung`);
    } catch (err) {
      if (err instanceof ApiError) payload = errBody(err.code, err.message, nowS);
      else { console.error('[mock] kesalahan internal', err); payload = errBody('INTERNAL', 'kesalahan internal', nowS); }
    }
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  });
  return {
    server,
    store,
    listen: (port = 8787, host = '127.0.0.1') => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve(server.address().port));
    }),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

/** Isi riwayat dari simulator (skenario demo) untuk halaman tren dashboard. Mengembalikan jumlah diterima. */
export async function seedFromSimulator(store, { days = 3, seed = 1, nowS = nowSec() } = {}) {
  const { generateMessages } = await import(new URL('../simulator/src/generator.js', import.meta.url).href);
  const startTs = nowS - Math.floor(days * 86400);
  let batch = [];
  let accepted = 0;
  const flush = (at) => {
    if (!batch.length) return;
    accepted += processPost(store, batch, at).accepted;
    batch = [];
  };
  for (const m of generateMessages({ scenario: 'demo', seed, startTs, durationS: nowS - startTs, loop: true })) {
    if (!m.payload) continue;
    batch.push(m.payload);
    if (batch.length >= 200) flush(Math.floor(m.simTime));
  }
  flush(nowS);
  return accepted;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  const tokens = env.MOCK_TOKENS ? env.MOCK_TOKENS.split(',').map((t) => t.trim()).filter(Boolean) : [DEV_TOKEN];
  const mock = createMockServer({ tokens });
  const argDays = process.argv.indexOf('--seed-days');
  const days = Number(argDays > 0 ? process.argv[argDays + 1] : env.MOCK_SEED_DAYS ?? 0);
  if (days > 0) {
    const n = await seedFromSimulator(mock.store, { days, seed: Number(env.MOCK_SEED ?? 1) });
    console.log(`[mock] seed ${days} hari dari simulator: ${n} reading, ${mock.store.events.length} event`);
  }
  const port = await mock.listen(Number(env.MOCK_PORT ?? 8787), env.MOCK_HOST ?? '127.0.0.1');
  console.log(`[mock] Apps Script v2 di http://${env.MOCK_HOST ?? '127.0.0.1'}:${port}/exec?token=${tokens[0] === DEV_TOKEN ? DEV_TOKEN : '<token>'}`);
  const stop = async () => { await mock.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
