import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createValidator } from 'energy-monitor-contract';
import { createMockAppsScript, DEV_TOKEN, READINGS_CSV_COLUMNS, EVENTS_CSV_COLUMNS, aggregate } from '../mock-appsscript.js';
import { createSender } from '../src/sender.js';

const require = createRequire(import.meta.url);
const fixturesDir = path.dirname(require.resolve('energy-monitor-contract/fixtures/manifest.json'));
const fixture = (name) => JSON.parse(readFileSync(path.join(fixturesDir, name), 'utf8'));
const NOW_S = 1794708000;

let mock;
let base;
before(async () => {
  mock = createMockAppsScript({ nowMs: () => NOW_S * 1000 });
  base = `http://127.0.0.1:${await mock.listen(0)}/exec`;
});
after(() => mock.close());

const post = async (body) => (await fetch(base, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })).json();
const get = async (params) => (await fetch(`${base}?${new URLSearchParams({ token: DEV_TOKEN, ...params })}`)).json();

function tel(seq, ts, extra = {}) {
  return { ...fixture('valid/telemetry.utility-normal.json'), seq, ts, ...extra };
}
function ev(seq, ts, type = 'utility_down', extra = {}) {
  return { ...fixture('valid/event.utility-down.json'), seq, ts, type, ...extra };
}

function assertMeta(res) {
  assert.equal(res.meta.schema_version, 1);
  assert.equal(res.meta.server_ts, NOW_S);
  assert.equal(res.meta.cached, false);
}

test('doPost: errors per contract', async () => {
  let r = await post('not json');
  assert.equal(r.error.code, 'BAD_REQUEST');
  assert.equal(r.error.retryable, false);
  assertMeta(r);
  assert.equal((await post({ readings: [], events: [] })).error.code, 'UNAUTHORIZED');
  assert.equal((await post({ token: 'x'.repeat(40), readings: [], events: [] })).error.code, 'UNAUTHORIZED');
  assert.equal((await post({ token: DEV_TOKEN, readings: [] })).error.code, 'BAD_REQUEST');
  r = await post({ token: DEV_TOKEN, readings: Array(501).fill({}), events: [] });
  assert.equal(r.error.code, 'PAYLOAD_TOO_LARGE');
  r = await post({ token: DEV_TOKEN, readings: [], events: Array(101).fill({}) });
  assert.equal(r.error.code, 'PAYLOAD_TOO_LARGE');
});

test('doPost: accepts, deduplicates, rejects items individually', async () => {
  const body = {
    token: DEV_TOKEN,
    readings: [tel(1, NOW_S - 60), tel(2, NOW_S - 58), tel(2, NOW_S - 58), tel(3, NOW_S - 56, { soc_pct: 101 }), tel(4, NOW_S + 61), tel(5, NOW_S - 54, { schema_version: 2 })],
    events: [ev(1, NOW_S - 59)],
  };
  const r = await post(body);
  assert.equal(r.ok, true);
  assertMeta(r);
  assert.deepEqual(r.data.readings, { received: 6, accepted: 2, duplicate: 1, rejected: 3 });
  assert.deepEqual(r.data.events, { received: 1, accepted: 1, duplicate: 0, rejected: 0 });
  assert.deepEqual(r.data.rejected_items.map((x) => [x.kind, x.index, x.code]), [
    ['reading', 3, 'SCHEMA_INVALID'],
    ['reading', 4, 'TS_IN_FUTURE'],
    ['reading', 5, 'UNSUPPORTED_SCHEMA_VERSION'],
  ]);
  const again = await post({ token: DEV_TOKEN, readings: [tel(1, NOW_S - 60)], events: [ev(1, NOW_S - 59)] });
  assert.equal(again.data.readings.duplicate, 1);
  assert.equal(again.data.events.duplicate, 1);
  // Old data is accepted (no past limit in Apps Script).
  const old = await post({ token: DEV_TOKEN, readings: [tel(9, NOW_S - 86400 * 2)], events: [] });
  assert.equal(old.data.readings.accepted, 1);
});

test('doGet: token and action errors', async () => {
  const noToken = await (await fetch(`${base}?action=latest`)).json();
  assert.equal(noToken.error.code, 'UNAUTHORIZED');
  assert.equal((await get({})).error.code, 'INVALID_ACTION');
  assert.equal((await get({ action: 'drop_tables' })).error.code, 'INVALID_ACTION');
  assert.equal((await get({ action: 'range', from: 'abc' })).error.code, 'INVALID_PARAM');
  assert.equal((await get({ action: 'range', from: '10', to: '10' })).error.code, 'INVALID_PARAM');
  assert.equal((await get({ action: 'range', downsample: '2m' })).error.code, 'INVALID_PARAM');
  assert.equal((await get({ action: 'range', device_id: 'BAD' })).error.code, 'INVALID_PARAM');
  assert.equal((await get({ action: 'events', type: 'boot,nope' })).error.code, 'INVALID_PARAM');
  assert.equal((await get({ action: 'events', limit: '501' })).error.code, 'INVALID_PARAM');
  assert.equal((await get({ action: 'export_csv', kind: 'x' })).error.code, 'INVALID_PARAM');
  const big = await get({ action: 'range', from: String(NOW_S - 5 * 86400), to: String(NOW_S), downsample: '1m' });
  assert.equal(big.error.code, 'RANGE_TOO_LARGE');
});

test('doGet latest, range, events, export_csv shapes', async () => {
  const latest = await get({ action: 'latest' });
  assert.equal(latest.ok, true);
  assert.equal(latest.data.reading.seq, 2, 'reading with the largest ts');
  assert.equal(latest.data.received_at, NOW_S);
  assert.equal(createValidator().validate('telemetry', latest.data.reading, { checkTs: false }).ok, true);
  assert.deepEqual((await get({ action: 'latest', device_id: 'em-none-01' })).data, { reading: null, received_at: null });

  const raw = await get({ action: 'range' });
  assert.equal(raw.data.downsample, 'raw');
  assert.equal(raw.data.bucket_s, 0);
  assert.equal(raw.data.from, NOW_S - 3600);
  assert.deepEqual(raw.data.points.map((p) => p.n), [1, 1]);
  const m = await get({ action: 'range', from: String(NOW_S - 86400), to: String(NOW_S) });
  assert.equal(m.data.downsample, '1m');
  assert.equal(m.data.points.at(-1).ts % 60, 0);
  assert.equal((await get({ action: 'range', from: String(NOW_S - 86400 * 7), to: String(NOW_S) })).data.downsample, '15m');
  assert.equal((await get({ action: 'range', from: String(NOW_S - 86400 * 30), to: String(NOW_S) })).data.downsample, '1h');

  await post({ token: DEV_TOKEN, readings: [], events: [ev(2, NOW_S - 30, 'ats_transfer', { detail: '=HYPERLINK("x")' }), ev(3, NOW_S - 30, 'boot')] });
  const evs = await get({ action: 'events', limit: '2' });
  assert.deepEqual(evs.data.events.map((e) => e.seq), [3, 2], 'newest first, seq desc on ts tie');
  assert.equal(evs.data.has_more, true);
  assert.equal(evs.data.events[0].severity, 'info');
  assert.equal(typeof evs.data.events[0].received_at, 'number');
  const filtered = await get({ action: 'events', type: 'utility_down' });
  assert.deepEqual(filtered.data.events.map((e) => e.type), ['utility_down']);

  const csv = await get({ action: 'export_csv' });
  assert.equal(csv.data.content_type, 'text/csv');
  assert.match(csv.data.filename, /^energy-readings-em-proto-01-\d{8}T\d{4}Z-\d{8}T\d{4}Z\.csv$/);
  const lines = csv.data.csv.split('\r\n');
  assert.equal(lines[0], READINGS_CSV_COLUMNS.join(','));
  assert.equal(lines.at(-1), '', 'ends with CRLF');
  assert.equal(csv.data.rows, lines.length - 2);

  const ecsv = await get({ action: 'export_csv', kind: 'events' });
  const elines = ecsv.data.csv.split('\r\n');
  assert.equal(elines[0], EVENTS_CSV_COLUMNS.join(','));
  assert.ok(ecsv.data.csv.includes(`"'=HYPERLINK(""x"")"`), 'formula sanitized and quoted');
  assert.match(elines[1], /^\d+,\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,/);
});

test('aggregate: mean, OR, max, last source, null runtime handling', () => {
  const a = tel(1, 120, { runtime_min_est: null, active_source: 'battery', load_level: 2, rssi: -60 });
  const b = tel(2, 150, { runtime_min_est: 100, active_source: 'utility', load_level: 1, rssi: -63, soc_pct: 80, alarms: { utility_down: true, battery_low: false, battery_critical: false } });
  const [p] = aggregate([a, b], 60);
  assert.equal(p.ts, 120);
  assert.equal(p.n, 2);
  assert.equal(p.runtime_min_est, 100);
  assert.equal(p.active_source, 'utility');
  assert.equal(p.load_level, 2);
  assert.equal(p.alarms.utility_down, true);
  assert.equal(p.rssi, -61);
  assert.equal(p.soc_pct, Math.round(((a.soc_pct + 80) / 2) * 10) / 10);
  assert.equal(aggregate([a], 60)[0].runtime_min_est, null);
});

test('mock failure injection and redirect are handled by the bridge sender', async () => {
  const m2 = createMockAppsScript({ redirect: true, nowMs: () => NOW_S * 1000 });
  const url = `http://127.0.0.1:${await m2.listen(0)}/exec`;
  const send = createSender({ url, token: DEV_TOKEN, timeoutMs: 5000 });
  const job = { readings: [tel(1, NOW_S - 10)], events: [] };
  try {
    for (const [mode, expected] of [['lock', 'retry'], ['internal', 'retry'], ['http500', 'retry'], ['html', 'retry'], ['drop', 'retry']]) {
      m2.failNext(1, mode);
      assert.equal((await send(job)).outcome, expected, mode);
    }
    assert.equal(m2.store.readings.length, 0);
    m2.failNext(1, 'after_write');
    assert.equal((await send(job)).outcome, 'retry');
    assert.equal(m2.store.readings.length, 1, 'stored although response was lost');
    const r = await send(job);
    assert.equal(r.outcome, 'ok', 'followed the 302 redirect');
    assert.equal(r.data.readings.duplicate, 1);
    const bad = createSender({ url, token: 'wrong-token-0000000000000000000000000', timeoutMs: 5000 });
    assert.equal((await bad(job)).outcome, 'unauthorized');
  } finally {
    await m2.close();
  }
});

// ---------- contract 1.0.1 ----------
test('1.0.1 doPost order: extra top-level property is BAD_REQUEST, but only after the token check', async () => {
  const extra = { token: DEV_TOKEN, readings: [], events: [], debug: true };
  const r = await post(extra);
  assert.equal(r.error.code, 'BAD_REQUEST');
  assert.match(r.error.message, /debug/);
  assert.equal((await post({ ...extra, token: 'y'.repeat(40) })).error.code, 'UNAUTHORIZED');
  assert.equal((await post('')).error.code, 'BAD_REQUEST');
  const fx = fixture('invalid/post-body.extra-property.json');
  assert.equal((await post({ ...fx, token: DEV_TOKEN })).error.code, 'BAD_REQUEST');
});

test('1.0.1 doGet order: token, action, device_id, then parameters', async () => {
  const q = (p) => fetch(`${base}?${new URLSearchParams(p)}`).then((r) => r.json());
  assert.equal((await q({ action: 'nope', device_id: 'BAD' })).error.code, 'UNAUTHORIZED');
  assert.equal((await q({ token: DEV_TOKEN, action: 'nope', device_id: 'BAD' })).error.code, 'INVALID_ACTION');
  const dev = await q({ token: DEV_TOKEN, action: 'export_csv', kind: 'bad', device_id: 'BAD' });
  assert.equal(dev.error.code, 'INVALID_PARAM');
  assert.match(dev.error.message, /device_id/);
});

test('1.0.1 range: bucket alignment on the UTC grid, raw keeps bounds, available_from', async () => {
  const from = NOW_S - 86400 + 17;
  const to = NOW_S - 1;
  const r = (await get({ action: 'range', from: String(from), to: String(to) })).data;
  assert.equal(r.downsample, '1m');
  assert.equal(r.from, Math.floor(from / 60) * 60);
  assert.equal(r.to, Math.ceil(to / 60) * 60);
  assert.ok(r.points.every((p) => p.ts >= r.from && p.ts < r.to));
  assert.equal(r.available_from, undefined);
  const raw = (await get({ action: 'range', from: String(NOW_S - 100), to: String(NOW_S - 3), downsample: 'raw' })).data;
  assert.deepEqual([raw.from, raw.to], [NOW_S - 100, NOW_S - 3]);
  const old = (await get({ action: 'range', from: String(NOW_S - 4 * 86400), to: String(NOW_S - 4 * 86400 + 3600) })).data;
  assert.equal(old.downsample, 'raw');
  assert.equal(old.available_from, Math.floor((NOW_S - 3 * 86400) / 60) * 60);
  assert.deepEqual(old.points, []);
  const longAgo = (await get({ action: 'range', from: String(NOW_S - 200 * 86400), to: String(NOW_S) })).data;
  assert.equal(longAgo.available_from, Math.floor((NOW_S - 120 * 86400) / 60) * 60);
});

test('1.0.1 export filename uses all, JSON returns original text, CSV re-sanitized once', async () => {
  const empty = createMockAppsScript({ nowMs: () => NOW_S * 1000 });
  const url = `http://127.0.0.1:${await empty.listen(0)}/exec`;
  try {
    const q = (p) => fetch(`${url}?${new URLSearchParams({ token: DEV_TOKEN, ...p })}`).then((r) => r.json());
    const csv = (await q({ action: 'export_csv' })).data;
    assert.match(csv.filename, /^energy-readings-all-\d{8}T\d{4}Z-\d{8}T\d{4}Z\.csv$/);
    assert.match(csv.filename, /^[a-z0-9TZ.-]+$/);
    await fetch(url, {
      method: 'POST',
      body: JSON.stringify({ token: DEV_TOKEN, readings: [], events: [ev(7, NOW_S - 5, 'boot', { detail: '-reset' })] }),
    });
    assert.equal(empty.store.events[0].event.detail, "'-reset", 'stored sanitized like a Sheet cell');
    assert.equal((await q({ action: 'events' })).data.events[0].detail, '-reset');
    const ecsv = (await q({ action: 'export_csv', kind: 'events' })).data;
    assert.match(ecsv.filename, /^energy-events-all-/);
    assert.ok(ecsv.csv.includes(",'-reset,"));
    assert.ok(!ecsv.csv.includes("''-reset"));
  } finally {
    await empty.close();
  }
});
