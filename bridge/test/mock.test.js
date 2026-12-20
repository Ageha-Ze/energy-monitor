import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { formatWib, parseWibTimestamp } from 'energy-monitor-contract/core';
import { createMockServer, seedFromSimulator, createStore, DEV_TOKEN } from '../mock-appsscript.js';

const NOW = Date.parse('2026-12-20T08:00:00Z') / 1000;
let clock = NOW;
let mock, base;

const payload = (ts, over = {}) => ({
  timestamp: formatWib(ts),
  pzem: { v: 219.5, i: 0.05, p: 3, e_wh: 70, e_kwh: 0.07, f: 50, pf: 0.3, alarm: 0 },
  md02: { 1: { temperature: 31, humidity: 50 }, 2: { temperature: 31, humidity: 50 }, 3: { temperature: 31, humidity: 50 } },
  control: { k1: 0, k2: 0, k3: 0 },
  mcbClosedStatus: 1,
  ...over,
});
const post = async (body, token = DEV_TOKEN, raw = false) => {
  const r = await fetch(`${base}/exec?token=${token}`, { method: 'POST', body: raw ? body : JSON.stringify(body) });
  assert.equal(r.status, 200);
  return r.json();
};
const get = async (qs, token = DEV_TOKEN) => (await fetch(`${base}/exec?${qs}&token=${token}`)).json();

before(async () => {
  mock = createMockServer({ now: () => clock });
  base = `http://127.0.0.1:${await mock.listen(0)}`;
});
after(() => mock.close());

test('POST tunggal diterima, amplop dan meta benar', async () => {
  const r = await post(payload(NOW - 100));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { accepted: 1, duplicates: 0, rejected: [] });
  assert.equal(r.meta.schema_version, 2);
  assert.equal(r.meta.server_ts, NOW);
  assert.equal(r.meta.cached, false);
});

test('POST pesan dobel dihitung duplicates, bukan error', async () => {
  const p = payload(NOW - 90);
  assert.equal((await post(p)).data.accepted, 1);
  const r = await post(p);
  assert.deepEqual(r.data, { accepted: 0, duplicates: 1, rejected: [] });
});

test('POST batch: diterima, dobel dalam batch, ditolak per item', async () => {
  const bad = payload(NOW - 70, { mcbClosedStatus: 'x' });
  const future = payload(NOW + 500);
  const old = payload(NOW - 8 * 86400);
  const r = await post([payload(NOW - 80), payload(NOW - 80), bad, future, old, payload(NOW - 75)]);
  assert.equal(r.data.accepted, 2);
  assert.equal(r.data.duplicates, 1);
  assert.deepEqual(r.data.rejected.map((x) => [x.index, x.code]), [[2, 'SCHEMA_INVALID'], [3, 'TS_IN_FUTURE'], [4, 'TS_TOO_OLD']]);
  assert.match(r.data.rejected[0].errors[0], /^\/mcbClosedStatus /);
});

test('POST error: token salah, JSON rusak, array kosong, >200, body bukan objek, terlalu besar', async () => {
  assert.equal((await post(payload(NOW), 'salah')).error.code, 'UNAUTHORIZED');
  assert.equal((await get('action=latest', 'salah')).error.code, 'UNAUTHORIZED');
  const noTok = await (await fetch(`${base}/exec?action=latest`)).json();
  assert.equal(noTok.error.code, 'UNAUTHORIZED');
  assert.equal((await post('{rusak', DEV_TOKEN, true)).error.code, 'BAD_REQUEST');
  assert.equal((await post([])).error.code, 'BAD_REQUEST');
  assert.equal((await post(Array.from({ length: 201 }, (_, i) => payload(NOW - 1000 - i)))).error.code, 'BAD_REQUEST');
  assert.equal((await post('5', DEV_TOKEN, true)).error.code, 'BAD_REQUEST');
  const big = await post(JSON.stringify({ x: 'a'.repeat(1048576 + 10) }), DEV_TOKEN, true);
  assert.equal(big.error.code, 'PAYLOAD_TOO_LARGE');
  assert.equal(big.error.retryable, false);
});

test('GET latest: reading, age_s, events', async () => {
  clock = NOW + 20;
  const r = await get('action=latest');
  assert.equal(r.ok, true);
  assert.equal(r.data.reading.ts_wib, formatWib(NOW - 75));
  assert.equal(r.data.age_s, 20);
  assert.equal('received_at' in r.data.reading, false);
  assert.ok(Array.isArray(r.data.events));
  clock = NOW;
});

test('GET action tidak dikenal dan parameter salah', async () => {
  assert.equal((await get('action=nope')).error.code, 'INVALID_ACTION');
  assert.equal((await get('action=range&from=1')).error.code, 'INVALID_PARAM');
  assert.equal((await get('action=range&from=100&to=50')).error.code, 'INVALID_PARAM');
  assert.equal((await get('action=range&from=abc&to=50')).error.code, 'INVALID_PARAM');
  assert.equal((await get(`action=range&from=${NOW - 3600}&to=${NOW}&resolution=2m`)).error.code, 'INVALID_PARAM');
  assert.equal((await get(`action=range&from=${NOW - 100 * 86400}&to=${NOW}`)).error.code, 'RANGE_TOO_LARGE');
});

// Dataset dengan kejadian: panas, kipas, MCB trip, pulih, di jam-jam sebelum NOW.
test('range dengan resolusi, events, export_csv pada dataset berkejadian', async () => {
  const m2 = createMockServer({ now: () => NOW });
  const b2 = `http://127.0.0.1:${await m2.listen(0)}`;
  const t0 = NOW - 3 * 3600;
  const items = [];
  for (let s = 0; s < 3 * 3600; s += 5) {
    const ts = t0 + s;
    const hot = s >= 1000 && s < 2000;
    const trip = s >= 1500 && s < 1800;
    items.push(payload(ts, {
      md02: { 1: { temperature: hot ? 37 : 31, humidity: 50 }, 2: { temperature: 31, humidity: 50 }, 3: { temperature: 31, humidity: 50 } },
      control: { k1: hot ? 1 : 0, k2: 0, k3: 0 },
      mcbClosedStatus: trip ? 0 : 1,
    }));
  }
  for (let i = 0; i < items.length; i += 200) {
    const r = await (await fetch(`${b2}/exec?token=${DEV_TOKEN}`, { method: 'POST', body: JSON.stringify(items.slice(i, i + 200)) })).json();
    assert.equal(r.data.rejected.length, 0);
  }
  const q = (qs) => fetch(`${b2}/exec?${qs}&token=${DEV_TOKEN}`).then((r) => r.json());

  // raw untuk rentang pendek
  const raw = await q(`action=range&from=${t0}&to=${t0 + 600}`);
  assert.equal(raw.data.resolution, 'raw');
  assert.equal(raw.data.rows.length, 120);
  assert.ok(raw.data.rows.every((r, j, a) => !j || r.ts > a[j - 1].ts));

  // auto 3 jam -> 1m, count 12 per menit
  const m1 = await q(`action=range&from=${t0}&to=${NOW}`);
  assert.equal(m1.data.resolution, '1m');
  assert.equal(m1.data.rows.length, 180);
  assert.equal(m1.data.rows[0].count, 12);
  const hotRow = m1.data.rows.find((r) => r.t1_min === 37);
  assert.equal(hotRow.t1_avg, 37);
  const tripRow = m1.data.rows.find((r) => r.mcb_min === 0);
  assert.ok(tripRow);
  assert.equal(tripRow.fan1_last, 0);

  // 5m dari 1m, selaras grid, rata-rata berbobot
  const m5 = await q(`action=range&from=${t0 + 7}&to=${NOW - 7}&resolution=5m`);
  assert.equal(m5.data.resolution, '5m');
  assert.equal(m5.data.from % 300, 0);
  assert.equal(m5.data.to % 300, 0);
  assert.ok(m5.data.from <= t0 + 7 && m5.data.to >= NOW - 7);
  assert.ok(m5.data.rows.every((r) => r.ts % 300 === 0));
  assert.equal(m5.data.rows[0].count, 60);
  const mixed = m5.data.rows.find((r) => r.t1_min === 31 && r.t1_max === 37);
  assert.ok(mixed && mixed.t1_avg > 31 && mixed.t1_avg < 37);
  const m1h = await q(`action=range&from=${t0}&to=${NOW}&resolution=1h`);
  assert.equal(m1h.data.rows.reduce((s, r) => s + r.count, 0), 2160);

  // events: urut terbaru dulu, histeresis tidak dobel
  const ev = await q(`action=events&from=${t0}&to=${NOW}`);
  const types = ev.data.events.map((e) => e.type);
  for (const t of ['room_hot', 'fan_on', 'mcb_trip', 'fan_blocked', 'mcb_restored', 'fan_blocked_cleared', 'fan_off', 'room_hot_cleared']) {
    assert.ok(types.includes(t), t);
  }
  assert.equal(types.filter((t) => t === 'room_hot').length, 1);
  assert.ok(ev.data.events.every((e, j, a) => !j || e.ts <= a[j - 1].ts));
  assert.equal((await q(`action=events&from=${t0}&to=${NOW}&limit=2`)).data.events.length, 2);
  assert.equal((await q('action=events&limit=0')).error.code, 'INVALID_PARAM');
  const latest = await q('action=latest');
  assert.ok(latest.data.events.length >= 8 && latest.data.events.length <= 20);

  // export_csv
  const csvRaw = await q(`action=export_csv&from=${t0}&to=${t0 + 60}`);
  const lines = csvRaw.data.csv.split('\n');
  assert.equal(lines[0], 'ts,ts_wib,v,i,p,e_wh,f,pf,pzem_alarm,t1,h1,t2,h2,t3,h3,k1,k2,k3,mcb,fan1,fan2,fan3,extra,received_at');
  assert.equal(csvRaw.data.rows, 12);
  assert.equal(lines.length, 12 + 2);
  assert.ok(csvRaw.data.csv.endsWith('\n') && !csvRaw.data.csv.includes('\r'));
  assert.match(csvRaw.data.filename, /^readings_20261220_20261220\.csv$/);
  const csv1m = await q(`action=export_csv&from=${t0}&to=${NOW}&resolution=1m`);
  assert.ok(csv1m.data.csv.startsWith('ts,ts_wib,count,v_avg'));
  const csvEv = await q(`action=export_csv&kind=events&from=${t0}&to=${NOW}`);
  assert.ok(csvEv.data.csv.startsWith('ts,ts_wib,type,room,severity,detail,received_at'));
  assert.ok(csvEv.data.rows >= 8);
  assert.equal((await q(`action=export_csv&kind=x&from=${t0}&to=${NOW}`)).error.code, 'INVALID_PARAM');
  await m2.close();
});

test('backfill (lebih tua dari reading terakhir) tidak menurunkan event', async () => {
  const m = createMockServer({ now: () => NOW });
  const b = `http://127.0.0.1:${await m.listen(0)}`;
  const send = (body) => fetch(`${b}/exec?token=${DEV_TOKEN}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
  await send(payload(NOW - 10));
  const r = await send(payload(NOW - 500, { mcbClosedStatus: 0 }));
  assert.equal(r.data.accepted, 1);
  assert.equal(m.store.events.length, 0);
  await m.close();
});

test('seed dari simulator mengisi riwayat berhari-hari', async () => {
  const store = createStore();
  const n = await seedFromSimulator(store, { days: 1, seed: 2, nowS: NOW });
  assert.ok(n > 10000);
  assert.ok(store.events.length > 5);
  const m = createMockServer({ now: () => NOW, store });
  const b = `http://127.0.0.1:${await m.listen(0)}`;
  const r = await (await fetch(`${b}/exec?action=range&from=${NOW - 86400}&to=${NOW}&token=${DEV_TOKEN}`)).json();
  assert.equal(r.data.resolution, '5m');
  assert.ok(r.data.rows.length > 250);
  await m.close();
});
