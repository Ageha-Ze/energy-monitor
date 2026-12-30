'use strict';
// Alur doPost/doGet/trigger dengan tiruan layanan Apps Script.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakes } = require('./helpers/fakes');
const { loadAll, fixture, manifest } = require('./helpers/load');

const NOW = manifest().reference_now; // 2026-12-20 15:54:05 WIB
const TOKEN = 'EXAMPLE_ONLY_token_0123456789abcdef';
let clock = NOW * 1000;
Date.now = () => clock;
const setNow = (s) => { clock = s * 1000; };

let F, G;
function fresh() {
  setNow(NOW);
  F = createFakes();
  G = loadAll(F.globals);
  F.props.set('API_TOKENS', 'other_token_xxxxxxxxxxxxxxxxxxxx, ' + TOKEN);
  G.setup();
  return G;
}
const T0 = () => G.parseWibTimestamp('2026-12-20 12:00:00');

function gw(ts, o) {
  return Object.assign({
    timestamp: G.formatWib(ts), pzem: { v: 220, i: 0.05, p: 3, e_wh: 70, e_kwh: 0.07, f: 50, pf: 0.3, alarm: 0 },
    md02: { 1: { temperature: 30, humidity: 60 }, 2: { temperature: 31, humidity: 61 }, 3: { temperature: 32, humidity: 62 } },
    control: { k1: 0, k2: 0, k3: 0 }, mcbClosedStatus: 1,
  }, o);
}
const withT1 = (t) => ({ md02: { 1: { temperature: t, humidity: 60 }, 2: { temperature: 31, humidity: 61 }, 3: { temperature: 32, humidity: 62 } } });

function post(body, token = TOKEN, raw = false) {
  const out = G.doPost({ parameter: token === null ? {} : { token }, postData: { contents: raw ? body : JSON.stringify(body) } });
  return JSON.parse(out.getContent());
}
function get(params, token = TOKEN) {
  return JSON.parse(G.doGet({ parameter: Object.assign(token === null ? {} : { token }, params) }).getContent());
}
const sheetRows = (name) => F.active.getSheetByName(name).dataRows();

// Payload gateway sejak 2026-12-25: pzem ringkas plus power meter PLN.
const gwPm = (ts, pm, o) => gw(ts, Object.assign({ pzem: { v: 226.3, i: 0.051, f: 50 }, pm }, o));

/** Ubah sheet hasil setup menjadi bentuk lama: tanpa kolom pm_*. */
function downgrade() {
  for (const [name, cols] of [['readings', G.READING_COLUMNS], ['readings_1m', G.READING_1M_COLUMNS]]) {
    const sh = F.active.getSheetByName(name);
    const old = cols.filter((c) => !c.startsWith('pm_')).length;
    sh.cells.forEach((r) => r && r.splice(old));
    sh.maxCols = old;
  }
}
const header = (name) => {
  const sh = F.active.getSheetByName(name);
  return sh.getRange(1, 1, 1, sh.getMaxColumns()).getValues()[0];
};

test('payload 2026-12-25: tersimpan, latest dan range memuat pm_*', () => {
  fresh();
  setNow(G.parseWibTimestamp('2026-12-25 19:44:15'));
  const r = post(fixture('valid/gateway.real-2026-12-25-pm.json'));
  assert.deepEqual(r.data, { accepted: 1, duplicates: 0, rejected: [] });
  const latest = get({ action: 'latest' }).data.reading;
  assert.deepEqual([latest.v, latest.p, latest.pf, latest.pzem_alarm, latest.pm_v, latest.pm_i, latest.pm_f], [226.3, null, null, null, 226.1, 0, 0]);
  assert.equal(sheetRows('events').length, 0);
});

test('sheet lama: dibaca sebagai null, header dilengkapi saat tulis tanpa mengubah data', () => {
  fresh();
  const t = T0();
  post(gw(t));
  G.aggregateTrigger();
  downgrade();
  F.cacheStore.clear();
  const oldRow = sheetRows('readings')[0];
  // baca sebelum ada tulisan baru
  assert.equal(get({ action: 'latest' }).data.reading.pm_v, null);
  const range = (resolution) => get({ action: 'range', from: String(t - 60), to: String(t + 120), resolution }).data.rows;
  assert.equal(range('raw')[0].pm_v, null);
  assert.equal(range('1m')[0].pm_v_avg, null);
  assert.equal(F.active.getSheetByName('readings').getMaxColumns(), 24);

  post([gwPm(t + 60, { v: 226, i: 0, f: 0 }), gwPm(t + 65, { v: 228, i: null, f: 0 })]);
  assert.deepEqual(header('readings'), G.READING_COLUMNS);
  assert.deepEqual(sheetRows('readings')[0].slice(0, 24), oldRow);
  G.aggregateTrigger();
  assert.deepEqual(header('readings_1m'), G.READING_1M_COLUMNS);
  const rows = range('1m');
  assert.deepEqual(rows.map((x) => [x.pm_v_avg, x.pm_i_avg, x.pm_f_avg, x.p_avg]), [[null, null, null, 3], [227, 0, 0, null]]);
  assert.deepEqual(range('raw').map((x) => x.pm_v), [null, 226, 228]);
  assert.equal(range('5m')[0].pm_v_avg, 227);
});

test('setup pada sheet lama menambah header tanpa menghapus data', () => {
  fresh();
  post(gw(T0()));
  downgrade();
  const before = sheetRows('readings')[0];
  G.setup();
  assert.deepEqual(header('readings'), G.READING_COLUMNS);
  assert.deepEqual(header('readings_1m'), G.READING_1M_COLUMNS);
  assert.deepEqual(sheetRows('readings')[0].slice(0, 24), before);
});

test('setup: sheet, header, trigger, tanpa sheet bawaan, idempoten', () => {
  fresh();
  const names = F.active.getSheets().map((s) => s.getName()).sort();
  assert.deepEqual(names, ['events', 'readings', 'readings_1m']);
  const hdr = (n) => F.active.getSheetByName(n).getRange(1, 1, 1, F.active.getSheetByName(n).getMaxColumns()).getValues()[0].filter((x) => x !== '');
  assert.deepEqual(hdr('readings'), G.READING_COLUMNS);
  assert.deepEqual(hdr('readings_1m'), G.READING_1M_COLUMNS);
  assert.deepEqual(hdr('events'), G.EVENT_COLUMNS);
  assert.equal(F.active.getSheetByName('readings_1m').getMaxColumns(), G.READING_1M_COLUMNS.length);
  assert.equal(F.active.tz, 'Asia/Jakarta');
  const spec = () => F.stats.triggers.map((t) => t.fn + ':' + t.spec.join('+')).sort();
  assert.deepEqual(spec(), ['aggregateTrigger:everyMinutes:5', 'retentionTrigger:everyDays:1+atHour:3']);
  G.setup();
  assert.equal(F.stats.triggers.length, 2);
});

test('doPost: satu payload nyata diterima dan tersimpan', () => {
  fresh();
  const payload = fixture('valid/gateway.real-2026-12-20-1554.json');
  const r = post(payload);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { accepted: 1, duplicates: 0, rejected: [] });
  assert.equal(r.meta.schema_version, 2);
  const rows = sheetRows('readings');
  assert.equal(rows.length, 1);
  assert.equal(rows[0][1], '2026-12-20 15:54:00');
  assert.equal(rows[0][G.READING_COLUMNS.indexOf('mcb')], 0);
  assert.equal(rows[0][G.READING_COLUMNS.indexOf('received_at')], NOW);
});

test('doPost: batch fixture, urut menurut ts', () => {
  fresh();
  const batch = fixture('valid/post-body.batch.json');
  const r = post(batch);
  assert.deepEqual(r.data, { accepted: 3, duplicates: 0, rejected: [] });
  const ts = sheetRows('readings').map((x) => x[0]);
  assert.deepEqual(ts, ts.slice().sort((a, b) => a - b));
});

test('doPost: dobel dengan timestamp sama (satu batch, antar panggilan, cache hilang)', () => {
  fresh();
  const p = gw(NOW - 10);
  assert.deepEqual(post([p, p]).data, { accepted: 1, duplicates: 1, rejected: [] });
  assert.deepEqual(post(p).data, { accepted: 0, duplicates: 1, rejected: [] });
  F.cacheStore.clear();
  assert.deepEqual(post(p).data, { accepted: 0, duplicates: 1, rejected: [] });
  assert.equal(sheetRows('readings').length, 1);
});

test('doPost: item invalid ditolak per item, item lain tetap masuk', () => {
  fresh();
  const r = post([
    gw(NOW - 5),
    fixture('invalid/gateway.timestamp-in-future.json'),
    fixture('invalid/gateway.timestamp-too-old.json'),
    fixture('invalid/gateway.k-2.json'),
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.data.accepted, 1);
  assert.deepEqual(r.data.rejected.map((x) => [x.index, x.code]), [[1, 'TS_IN_FUTURE'], [2, 'TS_TOO_OLD'], [3, 'SCHEMA_INVALID']]);
  assert.ok(r.data.rejected[0].errors[0].includes('/timestamp'));
});

test('doPost: timestamp tepat di batas jendela', () => {
  fresh();
  const r = post([gw(NOW + 60), gw(NOW + 61), gw(NOW - 7 * 86400), gw(NOW - 7 * 86400 - 1)]);
  assert.equal(r.data.accepted, 2);
  assert.deepEqual(r.data.rejected.map((x) => x.code), ['TS_IN_FUTURE', 'TS_TOO_OLD']);
});

test('doPost: token salah, hilang, daftar kedua, tanpa API_TOKENS', () => {
  fresh();
  assert.equal(post(gw(NOW), 'salah').error.code, 'UNAUTHORIZED');
  assert.equal(post(gw(NOW), null).error.code, 'UNAUTHORIZED');
  assert.equal(post(gw(NOW), 'other_token_xxxxxxxxxxxxxxxxxxxx').ok, true);
  assert.equal(get({ action: 'latest' }, 'salah').error.code, 'UNAUTHORIZED');
  assert.equal(sheetRows('readings').length, 1);
  F.props.delete('API_TOKENS');
  assert.equal(post(gw(NOW + 1)).error.code, 'UNAUTHORIZED');
  assert.equal(post(gw(NOW + 1)).error.retryable, false);
});

test('doPost: body rusak, bukan objek, kosong, terlalu banyak, terlalu besar', () => {
  fresh();
  assert.equal(post('{bad', TOKEN, true).error.code, 'BAD_REQUEST');
  assert.equal(post('', TOKEN, true).error.code, 'BAD_REQUEST');
  assert.equal(post('5', TOKEN, true).error.code, 'BAD_REQUEST');
  assert.equal(post('null', TOKEN, true).error.code, 'BAD_REQUEST');
  assert.equal(post([]).error.code, 'BAD_REQUEST');
  assert.equal(post(fixture('invalid/post-body.too-many-items.json')).error.code, 'BAD_REQUEST');
  const big = post('[' + '"' + 'x'.repeat(1048576) + '"]', TOKEN, true);
  assert.equal(big.error.code, 'PAYLOAD_TOO_LARGE');
  assert.equal(G.doPost({ parameter: { token: TOKEN } }).getContent().includes('BAD_REQUEST'), true);
});

test('doPost: LOCK_TIMEOUT retryable bila lock tidak tersedia', () => {
  fresh();
  F.stats.lockAvailable = false;
  const r = post(gw(NOW));
  assert.equal(r.error.code, 'LOCK_TIMEOUT');
  assert.equal(r.error.retryable, true);
  F.stats.lockAvailable = true;
  assert.equal(post(gw(NOW)).ok, true);
});

test('doPost: sanitasi formula pada sel teks (extra)', () => {
  fresh();
  post(gw(NOW - 5, { '=evil': 1 }));
  const row = sheetRows('readings')[0];
  assert.equal(row[G.READING_COLUMNS.indexOf('extra')], '{"=evil":1}');
  post(gw(NOW - 4, { x: '=1+1' }));
  assert.equal(F.active.getSheetByName('readings').formulas, 0);
});

test('event: histeresis berantai antar POST menghasilkan satu room_hot, state di Script Properties', () => {
  fresh();
  const t = T0();
  [35.5, 36.2, 35.6, 36.1].forEach((v, i) => post(gw(t + i * 5, withT1(v))));
  let evs = sheetRows('events');
  assert.deepEqual(evs.map((e) => e[2]), ['room_hot']);
  assert.equal(evs[0][3], 1);
  assert.deepEqual(JSON.parse(F.props.get('EVENT_STATE')).hot, [true, false, false]);
  post(gw(t + 20, withT1(34.9)));
  assert.deepEqual(sheetRows('events').map((e) => e[2]), ['room_hot', 'room_hot_cleared']);
  assert.equal(JSON.parse(F.props.get('LAST_READING')).ts, t + 20);
  assert.equal(JSON.parse(F.props.get('LAST_READING')).extra, null);
});

test('event: state script 40/35 (hotOn) terbaca; kipas yang sudah menyala langsung jadi alarm', () => {
  fresh();
  const t = T0();
  post(gw(t, withT1(34)));
  F.props.set('EVENT_STATE', JSON.stringify({ hot: [false, false, false], hotOn: 40 }));
  const before = sheetRows('events').length;
  post(gw(t + 5, { ...withT1(34), control: { k1: 1, k2: 0, k3: 0 } }));
  assert.deepEqual(sheetRows('events').slice(before).map((e) => e[2]), ['fan_on', 'room_hot']);
  assert.deepEqual(JSON.parse(F.props.get('EVENT_STATE')), { hot: [true, false, false] });
});

test('event: PLN padam dan kembali tertulis ke sheet, juga lewat pesan tanpa pm', () => {
  fresh();
  const t = T0();
  const on = { v: 220, i: 0.1 };
  const off = { v: 0, i: 0 };
  [on, off, off, off, off, on].forEach((pm, i) => post(gw(t + i * 5, { pm })));
  assert.deepEqual(sheetRows('events'), []); // empat kali 0 V: kabel longgar, bukan padam
  [off, off, off, undefined, off, off, off, on].forEach((pm, i) => post(gw(t + 100 + i * 5, { pm })));
  assert.deepEqual(sheetRows('events').map((e) => [e[2], e[4]]), [['pln_down', 'critical'], ['pln_restored', 'info']]);
});

test('event: pesan pertama gateway yang serba 0 tidak tertulis; sensor mati dua pesan tertulis', () => {
  fresh();
  const t = T0();
  const md = (x) => ({ md02: { 1: { temperature: x, humidity: x }, 2: { temperature: 31, humidity: 61 }, 3: { temperature: 32, humidity: 62 } } });
  const seq = [{ ...md(31), pm: { v: 226, i: 0 } }, { ...md(0), pm: { v: 0, i: 0 } }, { ...md(31), pm: { v: 226, i: 0 } }];
  seq.forEach((o, i) => post(gw(t + i * 5, o)));
  assert.equal(sheetRows('events').length, 0);
  [0, 0, 31].forEach((x, i) => post(gw(t + 20 + i * 5, md(x))));
  assert.deepEqual(sheetRows('events').map((e) => [e[2], e[3]]), [['sensor_fault', 1], ['sensor_restored', 1]]);
});

test('event: MCB trip, fan_blocked, urutan dan severity; reading pertama sudah buruk', () => {
  fresh();
  const t = T0();
  post(gw(t, { mcbClosedStatus: 0, control: { k1: 1, k2: 0, k3: 0 } }));
  assert.deepEqual(sheetRows('events').map((e) => e[2]), ['mcb_trip', 'fan_blocked']);
  post(gw(t + 5, { mcbClosedStatus: 1, control: { k1: 1, k2: 0, k3: 0 } }));
  assert.deepEqual(sheetRows('events').map((e) => e[2]), ['mcb_trip', 'fan_blocked', 'mcb_restored', 'fan_blocked_cleared', 'room_hot']);
  const e = get({ action: 'events', from: String(t - 10), to: String(t + 100) });
  assert.deepEqual(e.data.events.map((x) => x.type).sort(), ['fan_blocked', 'fan_blocked_cleared', 'mcb_restored', 'mcb_trip', 'room_hot']);
  assert.equal(e.data.events[0].ts >= e.data.events[3].ts, true);
});

test('event: backfill lebih tua dari reading terakhir tidak menurunkan event', () => {
  fresh();
  const t = T0();
  post(gw(t + 100));
  const r = post(gw(t, { mcbClosedStatus: 0 }));
  assert.equal(r.data.accepted, 1);
  assert.equal(sheetRows('events').length, 0);
  assert.equal(sheetRows('readings').length, 2);
});

test('agregasi 1m: menit tertutup, idempoten, nilai benar', () => {
  fresh();
  const t = T0();
  post([
    gw(t, withT1(30)), gw(t + 5, Object.assign(withT1(32), { mcbClosedStatus: 0 })), gw(t + 10, withT1(31)),
    gw(t + 65, withT1(34)),
  ]);
  G.aggregateTrigger();
  const rows = sheetRows('readings_1m');
  assert.equal(rows.length, 2);
  const col = (r, c) => r[G.READING_1M_COLUMNS.indexOf(c)];
  assert.equal(col(rows[0], 'ts'), t);
  assert.equal(col(rows[0], 'ts_wib'), '2026-12-20 12:00:00');
  assert.equal(col(rows[0], 'count'), 3);
  assert.equal(col(rows[0], 't1_avg'), 31);
  assert.equal(col(rows[0], 't1_min'), 30);
  assert.equal(col(rows[0], 't1_max'), 32);
  assert.equal(col(rows[0], 'mcb_min'), 0);
  assert.equal(col(rows[0], 'mcb_last'), 1);
  G.aggregateTrigger();
  G.aggregateTrigger();
  assert.equal(sheetRows('readings_1m').length, 2);
  assert.equal(Number(F.props.get('AGG_WATERMARK')) % 60, 0);
});

test('agregasi 1m: menit yang belum tertutup tidak ditulis', () => {
  fresh();
  const t = NOW - 30; // masih di menit berjalan
  post(gw(t));
  G.aggregateTrigger();
  assert.equal(sheetRows('readings_1m').length, 0);
  setNow(NOW + 300);
  G.aggregateTrigger();
  assert.equal(sheetRows('readings_1m').length, 1);
});

test('agregasi 1m: data terlambat di belakang watermark dihitung ulang tanpa duplikat', () => {
  fresh();
  const t = T0();
  post([gw(t, withT1(30)), gw(t + 10, withT1(32))]);
  G.aggregateTrigger();
  assert.equal(sheetRows('readings_1m')[0][2], 2);
  post(gw(t + 20, withT1(40)));
  assert.ok(F.props.get('AGG_DIRTY_FROM'));
  G.aggregateTrigger();
  const rows = sheetRows('readings_1m');
  assert.equal(rows.length, 1);
  assert.equal(rows[0][2], 3);
  assert.equal(F.props.get('AGG_DIRTY_FROM'), undefined);
});

test('range: raw, 1m (sebelum dan sesudah agregasi), 5m dari 1m, auto', () => {
  fresh();
  const t = T0();
  post([gw(t, withT1(30)), gw(t + 5, withT1(32)), gw(t + 10, withT1(31)), gw(t + 60, withT1(34)), gw(t + 300, withT1(40))]);
  const q = (res, extra) => get(Object.assign({ action: 'range', from: String(t), to: String(t + 600), resolution: res }, extra));

  const raw = q('raw');
  assert.equal(raw.data.resolution, 'raw');
  assert.equal(raw.data.rows.length, 5);
  assert.deepEqual(raw.data.rows.map((r) => r.t1), [30, 32, 31, 34, 40]);
  assert.equal('received_at' in raw.data.rows[0], false);

  const before = q('1m');
  assert.equal(before.data.rows.length, 3);
  G.aggregateTrigger();
  const after = q('1m');
  assert.deepEqual(after.data.rows, before.data.rows);
  assert.deepEqual(Object.keys(after.data.rows[0]), G.READING_1M_COLUMNS);

  const five = q('5m');
  assert.equal(five.data.resolution, '5m');
  assert.equal(five.data.rows.length, 2);
  assert.equal(five.data.rows[0].count, 4);
  assert.equal(five.data.rows[0].t1_avg, 31.75);
  assert.equal(five.data.rows[0].t1_max, 34);

  const auto = get({ action: 'range', from: String(t), to: String(t + 600) });
  assert.equal(auto.data.resolution, 'raw');
  const auto12 = get({ action: 'range', from: String(t), to: String(t + 6 * 3600) });
  assert.equal(auto12.data.resolution, '1m');
});

test('range: penyelarasan bucket, meta retensi, di luar retensi', () => {
  fresh();
  const t = T0();
  post(gw(t + 5));
  const r = get({ action: 'range', from: String(t + 7), to: String(t + 301), resolution: '5m' });
  assert.equal(r.data.from, t);
  assert.equal(r.data.to, t + 600);
  assert.equal(r.meta.retention_days, 45);
  assert.equal(r.meta.truncated, false);
  const old = get({ action: 'range', from: String(NOW - 60 * 86400), to: String(NOW - 59 * 86400), resolution: '1h' });
  assert.equal(old.ok, true);
  assert.deepEqual(old.data.rows, []);
  assert.equal(old.meta.truncated, true);
  const rawMeta = get({ action: 'range', from: String(NOW - 10 * 86400), to: String(NOW - 10 * 86400 + 60), resolution: 'raw' });
  assert.equal(rawMeta.meta.retention_days, 7);
  assert.equal(rawMeta.meta.truncated, true);
});

test('range: parameter salah, terlalu besar, action tak dikenal', () => {
  fresh();
  assert.equal(get({ action: 'range' }).error.code, 'INVALID_PARAM');
  assert.equal(get({ action: 'range', from: '10', to: '5' }).error.code, 'INVALID_PARAM');
  assert.equal(get({ action: 'range', from: '1', to: '9', resolution: '2m' }).error.code, 'INVALID_PARAM');
  assert.equal(get({ action: 'range', from: '1', to: String(1 + 91 * 86400) }).error.code, 'RANGE_TOO_LARGE');
  assert.equal(get({ action: 'range', from: String(NOW - 80 * 86400), to: String(NOW), resolution: '1m' }).error.code, 'RANGE_TOO_LARGE');
  assert.equal(get({ action: 'nope' }).error.code, 'INVALID_ACTION');
  assert.equal(get({}).error.code, 'INVALID_ACTION');
  assert.equal(get({ action: 'events', limit: '0' }).error.code, 'INVALID_PARAM');
  assert.equal(get({ action: 'export_csv', from: '1', to: '2', kind: 'x' }).error.code, 'INVALID_PARAM');
});

test('range: raw melebihi 20000 baris -> RANGE_TOO_LARGE', () => {
  fresh();
  const sh = F.active.getSheetByName('readings');
  sh.maxRows = 30000;
  const rows = [];
  for (let i = 0; i < 20001; i++) rows.push(G.readingToRow({ ts: NOW - 50000 + i, ts_wib: 'x', k1: 0, k2: 0, k3: 0, mcb: 1 }, NOW));
  sh.getRange(2, 1, rows.length, G.READING_COLUMNS.length).setValues(rows);
  const r = get({ action: 'range', from: String(NOW - 60000), to: String(NOW), resolution: 'raw' });
  assert.equal(r.error.code, 'RANGE_TOO_LARGE');
});

test('latest: kosong, lalu data, age_s, cache', () => {
  fresh();
  const empty = get({ action: 'latest' });
  assert.deepEqual(empty.data, { reading: null, age_s: null, events: [] });
  post(gw(NOW - 20, { mcbClosedStatus: 0 }));
  setNow(NOW + 7);
  const l = get({ action: 'latest' });
  assert.equal(l.data.reading.ts, NOW - 20);
  assert.equal(l.data.age_s, 7);
  assert.equal(l.data.events[0].type, 'mcb_trip');
  assert.equal(l.meta.cached, false);
  setNow(NOW + 9);
  const c = get({ action: 'latest' });
  assert.equal(c.meta.cached, true);
  assert.equal(c.data.age_s, 9);
  post(gw(NOW - 10));
  assert.equal(get({ action: 'latest' }).data.reading.ts, NOW - 10);
});

test('events: default 24 jam, terbaru dulu, limit', () => {
  fresh();
  const t = T0();
  [30, 37, 34, 37, 34].forEach((v, i) => post(gw(t + i * 5, withT1(v))));
  const e = get({ action: 'events' });
  assert.deepEqual(e.data.events.map((x) => x.type), ['room_hot_cleared', 'room_hot', 'room_hot_cleared', 'room_hot']);
  assert.equal(e.data.to - e.data.from, 86400);
  assert.equal(get({ action: 'events', limit: '2' }).data.events.length, 2);
});

test('export_csv: readings raw, 5m, events', () => {
  fresh();
  const t = T0();
  post([gw(t, withT1(30)), gw(t + 5, withT1(37))]);
  const r = get({ action: 'export_csv', from: String(t), to: String(t + 600), resolution: 'raw' });
  assert.equal(r.data.kind, 'readings');
  assert.equal(r.data.rows, 2);
  assert.equal(r.data.filename, 'readings_20261220_20261220.csv');
  const lines = r.data.csv.split('\n');
  assert.equal(lines[0], G.READING_COLUMNS.join(','));
  assert.equal(lines.length, 4);
  assert.equal(lines[3], '');
  assert.ok(lines[1].startsWith(t + ',2026-12-20 12:00:00,220,'));
  assert.ok(lines[1].endsWith(',' + NOW + ',,,')); // pm_* kosong di ujung
  const m = get({ action: 'export_csv', from: String(t), to: String(t + 600), resolution: '5m' });
  assert.equal(m.data.csv.split('\n')[0], G.READING_1M_COLUMNS.join(','));
  assert.equal(m.data.rows, 1);
  const ev = get({ action: 'export_csv', kind: 'events', from: String(t), to: String(t + 600) });
  assert.equal(ev.data.csv.split('\n')[0], G.EVENT_COLUMNS.join(','));
  assert.equal(ev.data.rows, 1);
  assert.ok(ev.data.csv.includes('room_hot'));
  assert.equal(ev.data.filename, 'events_20261220_20261220.csv');
});

test('retensi: readings 7 hari, readings_1m 45 hari, events 180 hari', () => {
  fresh();
  const t = T0();
  post([gw(t, withT1(30)), gw(t + 5, withT1(37))]);
  G.aggregateTrigger();
  assert.equal(sheetRows('readings').length, 2);
  assert.equal(sheetRows('readings_1m').length, 1);
  assert.equal(sheetRows('events').length, 1);

  setNow(NOW + 6 * 86400);
  G.retentionTrigger();
  assert.equal(sheetRows('readings').length, 2);

  setNow(NOW + 8 * 86400);
  const r = G.retentionTrigger();
  assert.equal(sheetRows('readings').length, 0);
  assert.equal(sheetRows('readings_1m').length, 1);
  assert.equal(sheetRows('events').length, 1);
  assert.equal(F.active.getSheetByName('readings').getLastRow(), 1);
  assert.equal(r.deleted.readings, 2);

  setNow(NOW + 50 * 86400);
  G.retentionTrigger();
  assert.equal(sheetRows('readings_1m').length, 0);
  assert.equal(sheetRows('events').length, 1);

  setNow(NOW + 200 * 86400);
  G.retentionTrigger();
  assert.equal(sheetRows('events').length, 0);
  assert.ok(Number(F.props.get('CELL_COUNT')) < 10000000);

  // sheet tetap bisa dipakai sesudah dikosongkan
  assert.equal(post(gw(NOW + 200 * 86400 - 5)).data.accepted, 1);
});

test('retensi: hanya awalan berurutan yang dihapus, data tak terurut aman', () => {
  fresh();
  post([gw(NOW - 3 * 86400), gw(NOW - 100)]);
  post(gw(NOW - 6 * 86400)); // backfill di akhir sheet
  setNow(NOW + 5 * 86400);
  G.retentionTrigger();
  // awalan: -3d (umur 8d) dihapus, lalu -100 (umur 5d) berhenti; backfill -6d tetap sampai jadi awalan
  assert.equal(sheetRows('readings').length, 2);
  setNow(NOW + 7 * 86400);
  G.retentionTrigger();
  assert.equal(sheetRows('readings').length, 0);
});

test('generateToken: 64 heksadesimal', () => {
  fresh();
  assert.match(G.generateToken(), /^[0-9a-f]{64}$/);
});
