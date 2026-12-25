'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadLib, fixture, plain } = require('./helpers/load');

const G = loadLib();
const NOW = 1797756845;
const T0 = G.parseWibTimestamp('2026-12-20 12:00:00');

function rd(ts, o) {
  return Object.assign({
    ts, ts_wib: G.formatWib(ts), v: 220, i: 0.05, p: 3, e_wh: 70, f: 50, pf: 0.3, pzem_alarm: 0,
    t1: 30, h1: 60, t2: 31, h2: 61, t3: 32, h3: 62, k1: 0, k2: 0, k3: 0, mcb: 1, fan1: 0, fan2: 0, fan3: 0, extra: null, pm_v: null, pm_i: null, pm_f: null,
  }, o);
}
function gw(ts, o) {
  return Object.assign({
    timestamp: G.formatWib(ts), pzem: { v: 220, i: 0.05, p: 3, e_wh: 70, e_kwh: 0.07, f: 50, pf: 0.3, alarm: 0 },
    md02: { 1: { temperature: 30, humidity: 60 }, 2: { temperature: 31, humidity: 61 }, 3: { temperature: 32, humidity: 62 } },
    control: { k1: 0, k2: 0, k3: 0 }, mcbClosedStatus: 1,
  }, o);
}

test('token: konstan-waktu, daftar dipisah koma, kosong ditolak', () => {
  assert.equal(G.tokenMatches('abc', 'abc'), true);
  assert.equal(G.tokenMatches('b', ' a , b ,c'), true);
  assert.equal(G.tokenMatches('abd', 'abc'), false);
  assert.equal(G.tokenMatches('ab', 'abc'), false);
  assert.equal(G.tokenMatches('', ''), false);
  assert.equal(G.tokenMatches('', 'abc'), false);
  assert.equal(G.tokenMatches(undefined, 'abc'), false);
  assert.equal(G.tokenMatches('abc', null), false);
  assert.equal(G.tokenMatches('abc', ',,'), false);
});

test('buildMinuteRows: rata-rata, min, max, last, abaikan null', () => {
  const rows = G.buildMinuteRows([
    rd(T0, { t1: 30, e_wh: 70, mcb: 1 }),
    rd(T0 + 5, { t1: 32, e_wh: 71, mcb: 0, fan1: 0 }),
    rd(T0 + 10, { t1: null, e_wh: null, k1: 1, fan1: 0, pzem_alarm: 1 }),
    rd(T0 + 65, { t1: 34 }),
  ]);
  assert.equal(rows.length, 2);
  const m = rows[0];
  assert.equal(m.ts, T0);
  assert.equal(m.ts_wib, '2026-12-20 12:00:00');
  assert.equal(m.count, 3);
  assert.equal(m.t1_avg, 31);
  assert.equal(m.t1_min, 30);
  assert.equal(m.t1_max, 32);
  assert.equal(m.e_wh_last, 71);
  assert.equal(m.mcb_min, 0);
  assert.equal(m.mcb_last, 1);
  assert.equal(m.k1_last, 1);
  assert.equal(m.pzem_alarm_max, 1);
  assert.deepEqual(Object.keys(m).sort(), G.READING_1M_COLUMNS.slice().sort());
  assert.equal(rows[1].ts, T0 + 60);
});

test('buildMinuteRows: semua null memberi null', () => {
  const [m] = G.buildMinuteRows([rd(T0, { t2: null }), rd(T0 + 5, { t2: null })]);
  assert.equal(m.t2_avg, null);
  assert.equal(m.t2_min, null);
  assert.equal(m.t2_max, null);
});

test('rebucket 5m: rata-rata berbobot count, min/max, last', () => {
  const mins = G.buildMinuteRows([
    rd(T0, { t1: 30 }), rd(T0 + 5, { t1: 32 }), rd(T0 + 10, { t1: 31 }),
    rd(T0 + 60, { t1: 34, e_wh: 90 }),
    rd(T0 + 300, { t1: 40 }),
  ]);
  const b = G.rebucket(mins, 300);
  assert.equal(b.length, 2);
  assert.equal(b[0].ts, T0);
  assert.equal(b[0].count, 4);
  assert.equal(b[0].t1_avg, 31.75);
  assert.equal(b[0].t1_min, 30);
  assert.equal(b[0].t1_max, 34);
  assert.equal(b[0].e_wh_last, 90);
  assert.equal(b[1].ts, T0 + 300);
  assert.equal(b[1].t1_avg, 40);
  assert.equal(G.rebucket(mins, 3600).length, 1);
});

test('planBatch: urut ts, dedup dalam batch dan terhadap known, penolakan per item', () => {
  const items = [
    gw(NOW - 5), gw(NOW - 10), gw(NOW - 5), gw(NOW + 120), { bad: 1 },
    gw(NOW - 20, { mcbClosedStatus: 7 }),
  ];
  const known = { [G.formatWib(NOW - 10)]: true };
  const p = G.planBatch(items, NOW, known, null, null);
  assert.deepEqual(p.readings.map((r) => r.ts), [NOW - 5]);
  assert.equal(p.duplicates, 2);
  assert.deepEqual(p.rejected.map((r) => [r.index, r.code]), [[3, 'TS_IN_FUTURE'], [4, 'SCHEMA_INVALID'], [5, 'SCHEMA_INVALID']]);
});

test('planBatch: event dan state histeresis berantai, backfill tanpa event', () => {
  let state = null, prev = null;
  const temps = [35.5, 36.2, 35.6, 36.1];
  const evs = [];
  temps.forEach((t, i) => {
    const p = G.planBatch([gw(T0 + i * 5, { md02: { 1: { temperature: t, humidity: 60 }, 2: { temperature: 31, humidity: 61 }, 3: { temperature: 32, humidity: 62 } } })], T0 + 100, {}, prev, state);
    evs.push(...p.events);
    prev = p.prev || prev;
    state = p.state;
  });
  assert.deepEqual(evs.map((e) => e.type), ['room_hot']);
  const back = G.planBatch([gw(T0 - 100)], T0 + 100, {}, prev, state);
  assert.equal(back.readings.length, 1);
  assert.equal(back.events.length, 0);
  assert.equal(back.prev, prev);
});

test('planBatch: item lebih dari 4 KB ditolak PAYLOAD_TOO_LARGE', () => {
  const p = G.planBatch([gw(NOW - 5, { big: 'x'.repeat(5000) })], NOW, {}, null, null);
  assert.equal(p.rejected[0].code, 'PAYLOAD_TOO_LARGE');
});

test('parameter GET', () => {
  assert.deepEqual(G.parseRangeParams({ from: '10', to: '20' }, { required: true, nowS: NOW }), { from: 10, to: 20 });
  assert.ok(G.parseRangeParams({ from: '10' }, { required: true, nowS: NOW }).error);
  assert.ok(G.parseRangeParams({ from: '20', to: '10' }, { required: true, nowS: NOW }).error);
  assert.ok(G.parseRangeParams({ from: 'abc', to: '10' }, { required: true, nowS: NOW }).error);
  assert.deepEqual(G.parseRangeParams({}, { required: false, defaultSpanS: 86400, nowS: NOW }), { from: NOW + 1 - 86400, to: NOW + 1 });
  assert.ok(G.parseResolutionParam({ resolution: '2m' }).error);
  assert.equal(G.parseResolutionParam({}).value, 'auto');
  assert.ok(G.parseKindParam({ kind: 'x' }).error);
  assert.equal(G.parseKindParam({}).value, 'readings');
  assert.equal(G.parseLimitParam({}).value, 200);
  assert.equal(G.parseLimitParam({ limit: '9999' }).value, 500);
  assert.ok(G.parseLimitParam({ limit: '0' }).error);
});

test('matchingIndices, indexRuns, countLeadingBelow', () => {
  assert.deepEqual(G.matchingIndices([1, 5, 6, 7, 20, 8, ''], 5, 9), [1, 2, 3, 5]);
  assert.deepEqual(G.indexRuns([1, 2, 3, 5]), [[1, 3], [5, 1]]);
  assert.equal(G.countLeadingBelow([1, 2, 9, 3], 5), 2);
  assert.equal(G.countLeadingBelow([], 5), 0);
});

test('CSV: kutip, sanitasi formula, LF, filename', () => {
  const csv = G.buildCsv(['a', 'b'], [[1, 'x,y'], [null, '=1+1'], ['q"r', 'ok']]);
  assert.equal(csv, 'a,b\n1,"x,y"\n,\'=1+1\n"q""r",ok\n');
  assert.equal(G.csvFilename('readings', G.parseWibTimestamp('2026-12-20 00:00:00'), G.parseWibTimestamp('2026-12-21 00:00:00')), 'readings_20261220_20261221.csv');
});

test('baris sheet: bolak-balik dan sanitasi extra', () => {
  const r = rd(T0, { extra: '=evil' });
  const row = G.readingToRow(r, NOW);
  assert.equal(row[G.READING_COLUMNS.indexOf('extra')], "'=evil");
  assert.equal(row.length, G.READING_COLUMNS.length);
  assert.deepEqual(plain(G.rowToReading(row)), plain(r));
  assert.equal(G.rowReceivedAt(row), NOW);
  const ev = { ts: T0, ts_wib: G.formatWib(T0), type: 'mcb_trip', room: null, severity: 'critical', detail: 'MCB trip' };
  assert.deepEqual(plain(G.rowToEvent(G.eventToRow(ev, NOW))), plain(ev));
});

test('amplop dan retryable', () => {
  const e = G.errorEnvelope('LOCK_TIMEOUT', 'x', NOW);
  assert.equal(e.ok, false);
  assert.equal(e.error.retryable, true);
  assert.equal(G.errorEnvelope('UNAUTHORIZED', 'x', NOW).error.retryable, false);
  assert.deepEqual(G.successEnvelope({}, NOW, false).meta, { schema_version: 2, server_ts: NOW, cached: false });
});

test('fixture batch lolos planBatch pada reference_now', () => {
  const items = fixture('valid/post-body.batch.json');
  const p = G.planBatch(items, NOW, {}, null, null);
  assert.equal(p.readings.length, items.length);
  assert.equal(p.rejected.length, 0);
});
