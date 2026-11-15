'use strict';
// Unit tests for the pure helpers in Lib.gs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadLib, fixture, plain } = require('./helpers/load');

const G = loadLib();
const TOKEN = 'EXAMPLE_ONLY_not_a_real_token_0123456789';

test('sanitizeCell: awalan apostrof untuk = + - @ tab CR, selain itu tidak berubah', () => {
  for (const s of ['=SUM(A1)', '+1', '-2', '@x', '\tx', '\rx']) assert.equal(G.sanitizeCell(s), "'" + s);
  for (const v of ['abc', "'=x", '', 12, -3.5, true, null]) assert.equal(G.sanitizeCell(v), v);
  assert.equal(G.unsanitizeCell("'=x"), '=x');
  assert.equal(G.unsanitizeCell("'abc"), "'abc");
});

test('utf8ByteLength', () => {
  for (const s of ['', 'abc', 'é', '€', '\u{1F50B}', 'a\u{1F50B}b€é']) {
    assert.equal(G.utf8ByteLength(s), Buffer.byteLength(s, 'utf8'), s);
  }
});

test('token: seluruh string dibandingkan, daftar dipisah koma, entri tidak valid diabaikan', () => {
  const other = 'b'.repeat(40);
  assert.equal(G.tokenMatches(TOKEN, TOKEN), true);
  assert.equal(G.tokenMatches(TOKEN, ` ${other} , ${TOKEN} `), true);
  assert.equal(G.tokenMatches(TOKEN.slice(0, 35), TOKEN), false);
  assert.equal(G.tokenMatches(TOKEN + 'x', TOKEN), false);
  assert.equal(G.tokenMatches(TOKEN, ''), false);
  assert.equal(G.tokenMatches(TOKEN, null), false);
  assert.equal(G.tokenMatches(undefined, TOKEN), false);
  assert.equal(G.tokenMatches('short', 'short'), false);
  assert.deepEqual(plain(G.parseTokenList('abc, ,' + TOKEN)), [TOKEN]);
});

test('parseJsonBody dan checkPostShape', () => {
  assert.equal(G.parseJsonBody('').code, 'BAD_REQUEST');
  assert.equal(G.parseJsonBody(null).code, 'BAD_REQUEST');
  assert.equal(G.parseJsonBody('{"a":').code, 'BAD_REQUEST');
  assert.equal(G.parseJsonBody('[1]').code, 'BAD_REQUEST');
  assert.equal(G.parseJsonBody('"x'.padEnd(512 * 1024 + 1, 'x')).code, 'PAYLOAD_TOO_LARGE');
  assert.equal(G.parseJsonBody('{}').ok, true);
  assert.equal(G.checkPostShape(fixture('invalid/post-body.wrong-type.json')).code, 'BAD_REQUEST');
  assert.equal(G.checkPostShape({ token: TOKEN, readings: [] }).code, 'BAD_REQUEST');
  assert.equal(G.checkPostShape({ token: TOKEN, readings: [], events: [], x: 1 }).code, 'BAD_REQUEST');
  assert.equal(G.checkPostShape({ token: TOKEN, readings: new Array(501).fill({}), events: [] }).code, 'PAYLOAD_TOO_LARGE');
  assert.equal(G.checkPostShape({ token: TOKEN, readings: [], events: new Array(101).fill({}) }).code, 'PAYLOAD_TOO_LARGE');
  assert.equal(G.checkPostShape(fixture('valid/post-body.batch.json')), null);
});

test('seq set: has, add, merge, trim', () => {
  let r = [];
  for (const s of [5, 3, 4, 10, 6, 0]) r = G.seqSetAdd(r, s);
  assert.deepEqual(plain(r), [[0, 0], [3, 6], [10, 10]]);
  assert.equal(G.seqSetHas(r, 4), true);
  assert.equal(G.seqSetHas(r, 7), false);
  r = G.seqSetAdd(r, 1);
  r = G.seqSetAdd(r, 2);
  assert.deepEqual(plain(r), [[0, 6], [10, 10]]);
  assert.deepEqual(plain(G.seqSetTrim([[0, 1], [3, 4], [6, 7]], 2)), [[3, 4], [6, 7]]);
  assert.deepEqual(plain(G.parseSeqState('garbage')), { u: 0, r: [] });
});

test('dedupKeysToPrune: stream lama, rusak, dan kelebihan dibuang', () => {
  const now = 1794708000;
  const props = {
    API_TOKENS: TOKEN,
    'dd|telemetry|a|00000001': JSON.stringify({ u: now - 10, r: [[0, 1]] }),
    'dd|telemetry|a|00000002': JSON.stringify({ u: now - 3 * 86400, r: [[0, 1]] }),
    'dd|event|a|00000001': 'rusak',
    'dd|event|a|00000003': JSON.stringify({ u: now - 20, r: [[0, 1]] }),
  };
  assert.deepEqual(plain(G.dedupKeysToPrune(props, now, 2 * 86400, 10)).sort(), ['dd|event|a|00000001', 'dd|telemetry|a|00000002']);
  assert.deepEqual(plain(G.dedupKeysToPrune(props, now, 2 * 86400, 1)).sort(),
    ['dd|event|a|00000001', 'dd|event|a|00000003', 'dd|telemetry|a|00000002']);
});

test('planPost: hitungan, dedup dalam batch dan antar request, rejected_items', () => {
  const now = 1794708000;
  const body = fixture('valid/post-body.batch.json');
  const r1 = G.planPost(body, now, {});
  assert.equal(r1.result.readings.received, body.readings.length);
  assert.equal(r1.result.readings.accepted, body.readings.length);
  assert.equal(r1.eventRows.length, body.events.length);
  // Second request with the stored dedup state: everything is duplicate.
  const r2 = G.planPost(body, now + 15, r1.dedupUpdates);
  assert.equal(r2.result.readings.duplicate, body.readings.length);
  assert.equal(r2.result.events.duplicate, body.events.length);
  assert.equal(r2.readingRows.length, 0);
  // Same item twice in one batch.
  const t = fixture('valid/telemetry.utility-normal.json');
  const r3 = G.planPost({ readings: [t, t], events: [] }, now, {});
  assert.deepEqual(plain(r3.result.readings), { received: 2, accepted: 1, duplicate: 1, rejected: 0 });
  // Invalid item does not fail the others; received = accepted + duplicate + rejected.
  const bad = fixture('invalid/post-body.invalid-item.json');
  const r4 = G.planPost(bad, now, {});
  const c = r4.result.readings;
  assert.equal(c.received, c.accepted + c.duplicate + c.rejected);
  assert.ok(c.rejected >= 1);
  assert.equal(r4.result.rejected_items[0].kind, 'reading');
  assert.equal(r4.result.rejected_items[0].code, 'SCHEMA_INVALID');
  // rejected_items capped at 50.
  const many = { readings: new Array(80).fill({}), events: [] };
  const r5 = G.planPost(many, now, {});
  assert.equal(r5.result.readings.rejected, 80);
  assert.equal(r5.result.rejected_items.length, 50);
  // Telemetry and event seq counters are separate streams.
  const ev = { ...fixture('valid/event.boot.json'), seq: t.seq };
  const r6 = G.planPost({ readings: [t], events: [ev] }, now, {});
  assert.equal(r6.result.events.accepted, 1);
});

test('telemetryToRow dan rowToTelemetry bolak-balik', () => {
  for (const f of ['valid/telemetry.utility-normal.json', 'valid/telemetry.runtime-null.json', 'valid/telemetry.alarms-active.json']) {
    const t = fixture(f);
    const row = G.telemetryToRow(t, 1794708001);
    assert.equal(row.length, G.READINGS_HEADER.length);
    assert.ok(row[1] instanceof Date);
    assert.equal(row[22], 1794708001);
    assert.deepEqual(plain(G.rowToTelemetry(row)), t, f);
  }
  // boot_id that Sheets turned into a number is restored.
  const row = G.telemetryToRow({ ...fixture('valid/telemetry.utility-normal.json'), boot_id: '00012345' }, 1);
  row[3] = 12345;
  assert.equal(G.rowToTelemetry(row).boot_id, '00012345');
});

test('eventToRow: severity dan sanitasi detail, bolak-balik', () => {
  const e = { ...fixture('valid/event.utility-down.json'), detail: '=HYPERLINK("http://x")' };
  const row = G.eventToRow(e, 1794708001);
  assert.equal(row.length, G.EVENTS_HEADER.length);
  assert.equal(row[6], 'warning');
  assert.equal(row[7], "'" + e.detail);
  const back = plain(G.rowToStoredEvent(row));
  assert.equal(back.detail, e.detail);
  assert.equal(back.severity, 'warning');
  assert.equal(back.received_at, 1794708001);
  const { severity, received_at, ...rest } = back;
  assert.deepEqual(rest, e);
});

function pt(ts, over = {}) {
  const t = fixture('valid/telemetry.utility-normal.json');
  return G.telemetryToPoint({ ...t, ts, ...over });
}

test('aggregatePoints mengikuti tabel agregasi kontrak', () => {
  const base = fixture('valid/telemetry.utility-normal.json');
  const pts = [
    pt(120, { load_p: 10, rssi: -60, runtime_min_est: null, load_level: 1, active_source: 'utility' }),
    pt(150, { load_p: 20, rssi: -61, runtime_min_est: 100, load_level: 2, active_source: 'battery',
      alarms: { ...base.alarms, battery_low: true } }),
    pt(130, { load_p: 30, rssi: -62, runtime_min_est: 200, load_level: 1, active_source: 'utility' }),
    pt(185, { load_p: 5, rssi: -70, runtime_min_est: null }),
  ];
  const out = plain(G.aggregatePoints(pts, 60).map(G.roundPoint));
  assert.equal(out.length, 2);
  const [a, b] = out;
  assert.equal(a.ts, 120);
  assert.equal(a.n, 3);
  assert.equal(a.load_p, 20);
  assert.equal(a.runtime_min_est, 150);
  assert.equal(a.active_source, 'battery'); // ts 150 is the largest in the bucket
  assert.equal(a.load_level, 2);
  assert.equal(a.alarms.battery_low, true);
  assert.equal(a.alarms.utility_down, false);
  assert.equal(a.rssi, -61);
  assert.equal(b.ts, 180);
  assert.equal(b.runtime_min_est, null);
  // Weighted re-bucketing of 1m points equals bucketing the raw readings directly.
  const raw = [];
  for (let s = 0; s < 600; s += 2) raw.push(pt(1794700800 + s, { load_p: (s % 37) + 1, rssi: -50 - (s % 9) }));
  const direct = plain(G.aggregatePoints(raw, 300).map(G.roundPoint));
  const viaMinutes = plain(G.aggregatePoints(G.aggregatePoints(raw, 60), 300).map(G.roundPoint));
  assert.deepEqual(viaMinutes, direct);
});

test('buildBucketPoints menggabungkan readings_1m dan reading mentah terbaru', () => {
  const minuteRows = G.buildMinuteRows([pt(60), pt(62), pt(130)].map((p, i) => ({
    ...fixture('valid/telemetry.utility-normal.json'), ts: p.ts, seq: i,
  })), 0, 180);
  assert.equal(minuteRows.length, 2);
  const minutePoints = minuteRows.map(G.row1mToPoint);
  const rawTail = [{ ...fixture('valid/telemetry.utility-normal.json'), ts: 200 }];
  const out = plain(G.buildBucketPoints(minutePoints, rawTail, 300));
  assert.equal(out.length, 1);
  assert.equal(out[0].ts, 0);
  assert.equal(out[0].n, 4);
});

test('resolveDownsample dan batas titik', () => {
  assert.equal(G.resolveDownsample('auto', 0, 7200), 'raw');
  assert.equal(G.resolveDownsample('auto', 0, 7201), '1m');
  assert.equal(G.resolveDownsample('auto', 0, 172800), '1m');
  assert.equal(G.resolveDownsample('auto', 0, 172801), '15m');
  assert.equal(G.resolveDownsample('auto', 0, 14 * 86400), '15m');
  assert.equal(G.resolveDownsample('auto', 0, 14 * 86400 + 1), '1h');
  assert.equal(G.resolveDownsample('5m', 0, 10), '5m');
  assert.equal(G.bucketCount(0, 6000 * 60, 60), 6000);
  assert.equal(G.bucketCount(0, 6000 * 60 + 1, 60), 6001);
});

test('parseRangeParams, parseEventsParams, parseDeviceParam', () => {
  const now = 1794708000;
  assert.deepEqual(plain(G.parseRangeParams({}, now, 3600)),
    { from: now - 3600, to: now, downsample: 'raw', bucket_s: 0, requested_from: now - 3600, requested_to: now });
  assert.deepEqual(plain(G.parseRangeParams({ to: '1000000', downsample: '1h' }, now, 86400)),
    { from: 910800, to: 1000800, downsample: '1h', bucket_s: 3600, requested_from: 913600, requested_to: 1000000 });
  // Resolution from the requested span (7201 s -> 1m), then aligned outward to whole minutes.
  const a = plain(G.parseRangeParams({ from: '1794700830', to: '1794708031' }, now, 3600));
  assert.equal(a.downsample, '1m');
  assert.equal(a.from, 1794700800);
  assert.equal(a.to, 1794708060);
  // Raw keeps [from, to) as requested.
  const r = plain(G.parseRangeParams({ from: '1794700830', to: '1794700901', downsample: 'raw' }, now, 3600));
  assert.equal(r.from, 1794700830);
  assert.equal(r.to, 1794700901);
  assert.equal(G.availableFrom(1794708031, 3), Math.floor((1794708031 - 3 * 86400) / 60) * 60);
  assert.match(G.parseRangeParams({ from: '1.5' }, now, 3600).error, /from/);
  assert.match(G.parseRangeParams({ from: 'abc' }, now, 3600).error, /from harus integer epoch detik/);
  assert.ok(G.parseRangeParams({ from: '10', to: '10' }, now, 3600).error);
  assert.ok(G.parseRangeParams({ downsample: '2m' }, now, 3600).error);
  const ev = plain(G.parseEventsParams({ type: 'boot, ats_transfer', limit: '5' }));
  assert.deepEqual(ev, { from: null, to: null, types: ['boot', 'ats_transfer'], limit: 5 });
  assert.equal(G.parseEventsParams({}).limit, 100);
  assert.ok(G.parseEventsParams({ type: 'boot,meledak' }).error);
  for (const l of ['0', '501', '-1', 'x', '2.5']) assert.ok(G.parseEventsParams({ limit: l }).error, l);
  assert.equal(G.parseEventsParams({ limit: '500' }).limit, 500);
  assert.equal(G.parseDeviceParam({}).value, null);
  assert.equal(G.parseDeviceParam({ device_id: 'em-proto-01' }).value, 'em-proto-01');
  assert.ok(G.parseDeviceParam({ device_id: '=cmd' }).error);
  assert.ok(G.parseExportKind({ kind: 'status' }).error);
  assert.equal(G.parseExportKind({}).value, 'readings');
});

test('filterEvents: urut ts turun lalu seq turun, filter, paging', () => {
  const mk = (ts, seq, type, dev = 'em-proto-01') => ({ ts, seq, type, device_id: dev });
  const all = [mk(10, 1, 'boot'), mk(20, 2, 'utility_down'), mk(20, 3, 'ats_transfer'), mk(30, 4, 'boot', 'em-sim-01')];
  const out = plain(G.filterEvents(all, { from: null, to: null, types: null, deviceId: null }));
  assert.deepEqual(out.map((e) => e.seq), [4, 3, 2, 1]);
  assert.deepEqual(plain(G.filterEvents(all, { from: 10, to: 30, types: null, deviceId: null })).map((e) => e.seq), [3, 2, 1]);
  assert.deepEqual(plain(G.filterEvents(all, { types: ['boot'], deviceId: 'em-proto-01' })).map((e) => e.seq), [1]);
  const page = plain(G.pageEvents(out, 2));
  assert.equal(page.events.length, 2);
  assert.equal(page.has_more, true);
  assert.equal(G.pageEvents(out, 4).has_more, false);
});

test('format waktu dan CSV', () => {
  const ts = 1794700800; // 2026-11-15T00:00:00Z
  assert.equal(G.formatUtcIso(ts), '2026-11-15T00:00:00Z');
  assert.equal(G.formatWib(ts), '2026-11-15 07:00:00');
  assert.equal(G.formatCompactUtc(ts), '20261115T0000Z');
  assert.equal(G.monthKeyUtc(ts), '2026_11');
  assert.equal(G.csvFilename('readings', 'em-proto-01', ts, ts + 86400),
    'energy-readings-em-proto-01-20261115T0000Z-20261116T0000Z.csv');
  assert.equal(G.csvCell(null), '');
  assert.equal(G.csvCell(true), 'true');
  assert.equal(G.csvCell(-0.52), '-0.52');
  assert.equal(G.csvCell('a,b'), '"a,b"');
  assert.equal(G.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(G.csvCell('=1+1'), "'=1+1");
  assert.equal(G.csvCell('-x,y'), '"\'-x,y"');
  assert.equal(G.buildCsv(['a', 'b'], [[1, null], ['x', false]]), 'a,b\r\n1,\r\nx,false\r\n');
  const e = { ...fixture('valid/event.utility-down.json'), severity: 'warning', received_at: 1 };
  const row = G.eventToCsvRow(e);
  assert.equal(row.length, G.CSV_EVENTS_HEADER.length);
  const p = G.roundPoint(pt(ts));
  assert.equal(G.pointToCsvRow(p, 'em-proto-01').length, G.CSV_READINGS_HEADER.length);
});

test('helper pemindaian baris', () => {
  const col = [[5], [7], [''], [9], [3], [12]];
  assert.deepEqual(plain(G.matchingRowIndices(col, null, 5, 10, null)), [0, 1, 3]);
  const dev = [['a'], ['b'], [''], ['a'], ['a'], ['a']];
  assert.deepEqual(plain(G.matchingRowIndices(col, dev, 0, 100, 'a')), [0, 3, 4, 5]);
  assert.deepEqual(plain(G.indexRuns([0, 1, 3, 4, 5, 9])), [{ start: 0, length: 2 }, { start: 3, length: 3 }, { start: 9, length: 1 }]);
  assert.equal(G.countLeadingBelow([[1], [2], [5], [1]], 3), 2);
  const arr = [1, 3, 3, 5, 9];
  assert.equal(G.lowerBound(arr.length, (i) => arr[i], 3), 1);
  assert.equal(G.lowerBound(arr.length, (i) => arr[i], 4), 3);
  assert.equal(G.lowerBound(arr.length, (i) => arr[i], 10), 5);
  assert.equal(G.minTs([[''], [9], [4]]), 4);
});

test('aggregationWindow: hanya menit yang sudah lewat 20 menit', () => {
  const now = 1794708000;
  const w = plain(G.aggregationWindow(now - 7200, now, 360));
  assert.deepEqual(w, { from: now - 7200, to: Math.floor((now - 1200) / 60) * 60 });
  assert.equal(G.aggregationWindow(Math.floor((now - 1200) / 60) * 60, now, 360), null);
  assert.equal(plain(G.aggregationWindow(0, now, 360)).to, 360 * 60);
});

test('envelope respons sesuai kontrak', () => {
  assert.deepEqual(plain(G.errorEnvelope('LOCK_TIMEOUT', 'x', 5)),
    { ok: false, error: { code: 'LOCK_TIMEOUT', message: 'x', retryable: true }, meta: { schema_version: 1, server_ts: 5, cached: false } });
  assert.equal(G.errorEnvelope('UNAUTHORIZED', 'x', 5).error.retryable, false);
  assert.equal(G.errorEnvelope('INTERNAL', 'x', 5).error.retryable, true);
  assert.deepEqual(JSON.parse(G.successJsonFromDataJson('{"a":1}', 7, true)),
    { ok: true, data: { a: 1 }, meta: { schema_version: 1, server_ts: 7, cached: true } });
});

test('dedupKeysToPruneOnPost: diam di bawah ambang, pangkas aliran tertua di atasnya', () => {
  const now = 1794708000;
  const props = { API_TOKENS: TOKEN };
  for (let i = 0; i < 5; i++) props['dd|telemetry|a|0000000' + i] = JSON.stringify({ u: now - 100 + i, r: [[0, 1]] });
  const updates = { 'dd|telemetry|a|new00000': JSON.stringify({ u: now, r: [[0, 0]] }) };
  // 6 streams, threshold 6: nothing to do.
  assert.deepEqual(plain(G.dedupKeysToPruneOnPost(props, updates, now, 6, 4, 10)), []);
  // Over the threshold: the oldest go first, the stream being updated is kept.
  assert.deepEqual(plain(G.dedupKeysToPruneOnPost(props, updates, now, 5, 4, 10)),
    ['dd|telemetry|a|00000000', 'dd|telemetry|a|00000001']);
  // Delete budget per request.
  assert.deepEqual(plain(G.dedupKeysToPruneOnPost(props, updates, now, 5, 4, 1)), ['dd|telemetry|a|00000000']);
  // Updating an existing stream does not count as a new one.
  const upd2 = { 'dd|telemetry|a|00000000': JSON.stringify({ u: now, r: [[0, 2]] }) };
  assert.deepEqual(plain(G.dedupKeysToPruneOnPost(props, upd2, now, 5, 4, 10)), []);
});

test('nextGeneration: penghitung naik, mulai dari jam bila kosong atau rusak', () => {
  assert.equal(G.nextGeneration('41', 1000), '42');
  assert.equal(G.nextGeneration(null, 1794708000123), '1794708000123');
  assert.equal(G.nextGeneration('abc', 5), '5');
  assert.equal(G.nextGeneration('0', 5), '5');
});
