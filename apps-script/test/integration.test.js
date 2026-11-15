'use strict';
// doPost/doGet/triggers end to end against in-memory fakes of the Apps Script services.
// Verifies response shapes and error codes from docs/data-contract.md, not Google behaviour itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAll, fixture, plain } = require('./helpers/load');
const { createFakes } = require('./helpers/fakes');

const TOKEN = 'EXAMPLE_ONLY_not_a_real_token_0123456789';
const T0 = 1794700800; // 2026-11-15T00:00:00Z

function setupEnv(now) {
  const env = createFakes();
  const G = loadAll(env.globals);
  env.clock = { now };
  G.nowS_ = () => env.clock.now;
  env.props.set('API_TOKENS', TOKEN);
  G.setup();
  env.G = G;
  env.post = (body) => {
    const out = G.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } });
    assert.equal(out.mime, 'application/json');
    return JSON.parse(out.getContent());
  };
  env.get = (params) => JSON.parse(G.doGet({ parameter: { token: TOKEN, ...params } }).getContent());
  env.sheet = (name) => env.active.getSheetByName(name);
  return env;
}

function reading(i, over = {}) {
  const base = fixture('valid/telemetry.utility-normal.json');
  return {
    ...base,
    ts: T0 + 2 * i,
    seq: i,
    load_p: 10 + (i % 7),
    rssi: -60 - (i % 5),
    ...over,
  };
}

function assertMeta(res) {
  assert.equal(res.meta.schema_version, 1);
  assert.equal(typeof res.meta.server_ts, 'number');
  assert.equal(typeof res.meta.cached, 'boolean');
}

function assertError(res, code) {
  assert.equal(res.ok, false, JSON.stringify(res));
  assert.equal(res.error.code, code);
  assert.equal(typeof res.error.message, 'string');
  assert.equal(typeof res.error.retryable, 'boolean');
  assertMeta(res);
}

test('setup membuat sheet, header, kolom dipangkas, trigger terpasang', () => {
  const env = setupEnv(T0);
  const G = env.G;
  assert.equal(env.active.tz, 'Asia/Jakarta');
  assert.equal(env.sheet('Sheet1'), null);
  assert.deepEqual(env.sheet('readings').cells[0], G.READINGS_HEADER);
  assert.equal(env.sheet('readings').getMaxColumns(), 24);
  assert.equal(env.sheet('readings_1m').getMaxColumns(), 20);
  assert.equal(env.sheet('events').getMaxColumns(), 16);
  G.setup(); // idempotent
  assert.deepEqual(env.stats.triggers.map((t) => t.fn).sort(), ['aggregateTrigger', 'retentionTrigger']);
});

test('doPost: error envelope sesuai kontrak', () => {
  const env = setupEnv(T0 + 3600);
  assertError(env.post('bukan json'), 'BAD_REQUEST');
  assertError(env.post(fixture('invalid/post-body.missing-token.json')), 'UNAUTHORIZED');
  assertError(env.post({ token: 'x'.repeat(40), readings: [], events: [] }), 'UNAUTHORIZED');
  assertError(env.post(fixture('invalid/post-body.wrong-type.json')), 'BAD_REQUEST');
  // Extra top-level property: BAD_REQUEST naming it, but only after the token check.
  const extra = env.post(fixture('invalid/post-body.extra-property.json'));
  assertError(extra, 'BAD_REQUEST');
  assert.match(extra.error.message, /status/);
  assertError(env.post({ ...fixture('invalid/post-body.extra-property.json'), token: 'y'.repeat(40) }), 'UNAUTHORIZED');
  assertError(env.post(''), 'BAD_REQUEST');
  assertError(env.post({ token: TOKEN, readings: new Array(501).fill({}), events: [] }), 'PAYLOAD_TOO_LARGE');
  assertError(env.G.doPost({}) && JSON.parse(env.G.doPost({}).getContent()), 'BAD_REQUEST');
  env.stats.lockAvailable = false;
  const locked = env.post(fixture('valid/post-body.empty.json'));
  assertError(locked, 'LOCK_TIMEOUT');
  assert.equal(locked.error.retryable, true);
  env.stats.lockAvailable = true;
  // Token missing from Script Properties: every request is unauthorized.
  env.props.delete('API_TOKENS');
  env.G.clearConfigCache();
  assertError(env.post(fixture('valid/post-body.empty.json')), 'UNAUTHORIZED');
});

test('doPost: batch fixture, satu setValues per sheet, idempoten, sanitasi', () => {
  const env = setupEnv(1794708000);
  const body = fixture('valid/post-body.batch.json');
  const res = env.post(body);
  assert.equal(res.ok, true);
  assertMeta(res);
  assert.equal(res.meta.cached, false);
  assert.deepEqual(res.data.readings, { received: body.readings.length, accepted: body.readings.length, duplicate: 0, rejected: 0 });
  assert.deepEqual(res.data.events, { received: body.events.length, accepted: body.events.length, duplicate: 0, rejected: 0 });
  assert.deepEqual(res.data.rejected_items, []);
  assert.equal(env.sheet('readings').setValuesCalls, 1 + 1); // header + one batch
  assert.equal(env.sheet('events').setValuesCalls, 1 + 1);
  const again = env.post(body);
  assert.equal(again.data.readings.duplicate, body.readings.length);
  assert.equal(again.data.events.duplicate, body.events.length);
  assert.equal(env.sheet('readings').dataRows().length, body.readings.length);

  const ev = { ...fixture('valid/event.utility-down.json'), seq: 77, detail: '=IMPORTXML("http://x","//a")' };
  const bad = fixture('invalid/post-body.invalid-item.json');
  const mixed = env.post({ token: TOKEN, readings: bad.readings, events: [ev] });
  assert.equal(mixed.ok, true);
  assert.ok(mixed.data.readings.rejected >= 1);
  assert.equal(mixed.data.rejected_items[0].code, 'SCHEMA_INVALID');
  assert.equal(env.sheet('events').formulas, 0);
  const stored = env.sheet('events').dataRows().find((r) => r[4] === 77);
  assert.equal(stored[7], "'" + ev.detail);
  assert.equal(stored[6], 'warning');

  const future = env.post({ token: TOKEN, readings: [reading(5, { ts: 1794708000 + 61 })], events: [] });
  assert.equal(future.data.rejected_items[0].code, 'TS_IN_FUTURE');
});

test('doGet: token, action, parameter', () => {
  const env = setupEnv(T0);
  assertError(JSON.parse(env.G.doGet({ parameter: { action: 'latest' } }).getContent()), 'UNAUTHORIZED');
  assertError(JSON.parse(env.G.doGet({ parameter: { action: 'latest', token: TOKEN + 'x' } }).getContent()), 'UNAUTHORIZED');
  assertError(env.get({}), 'INVALID_ACTION');
  assertError(env.get({ action: 'drop' }), 'INVALID_ACTION');
  assertError(env.get({ action: 'constructor' }), 'INVALID_ACTION');
  assertError(env.get({ action: 'latest', device_id: 'BAD' }), 'INVALID_PARAM');
  assertError(env.get({ action: 'range', from: 'x' }), 'INVALID_PARAM');
  assertError(env.get({ action: 'range', from: '10', to: '5' }), 'INVALID_PARAM');
  assertError(env.get({ action: 'range', downsample: '2m' }), 'INVALID_PARAM');
  assertError(env.get({ action: 'events', type: 'boot,nope' }), 'INVALID_PARAM');
  assertError(env.get({ action: 'events', limit: '0' }), 'INVALID_PARAM');
  assertError(env.get({ action: 'export_csv', kind: 'status' }), 'INVALID_PARAM');
  assertError(env.get({ action: 'range', from: String(T0 - 6001 * 60), to: String(T0), downsample: '1m' }), 'RANGE_TOO_LARGE');
  // Check order: token, action, device_id, then action parameters.
  assertError(JSON.parse(env.G.doGet({ parameter: { action: 'nope', device_id: 'BAD' } }).getContent()), 'UNAUTHORIZED');
  assertError(env.get({ action: 'nope', device_id: 'BAD', from: 'x' }), 'INVALID_ACTION');
  const dev = env.get({ action: 'range', device_id: 'BAD', from: 'x' });
  assertError(dev, 'INVALID_PARAM');
  assert.match(dev.error.message, /device_id/);
  assertError(env.get({ action: 'range', from: 'x', to: String(T0), downsample: '1m' }), 'INVALID_PARAM');
});

test('range: penyejajaran bucket, available_from, data terlambat tidak mengubah agregat', () => {
  const env = setupEnv(T0);
  const G = env.G;
  loadThreeHours(env);
  env.clock.now = T0 + 3 * 3600 + 1260;
  G.aggregateTrigger();
  const wm = Number(env.props.get('AGG_WATERMARK'));

  // 1m from an unaligned span: widened outward to whole minutes, every point is a full bucket.
  const q = { action: 'range', from: String(T0 + 30), to: String(T0 + 7231), downsample: 'auto' };
  const res = env.get(q);
  assert.equal(res.data.downsample, '1m');
  assert.equal(res.data.from, T0);
  assert.equal(res.data.to, T0 + 7260);
  assert.equal(res.data.points.length, 121);
  assert.equal(res.data.points[0].ts, T0);
  assert.equal(res.data.points[0].n, 30);
  assert.equal('available_from' in res.data, false);
  // Raw keeps the requested bounds.
  const raw = env.get({ action: 'range', from: String(T0 + 31), to: String(T0 + 41), downsample: 'raw' });
  assert.equal(raw.data.from, T0 + 31);
  assert.deepEqual(raw.data.points.map((p) => p.ts), [T0 + 32, T0 + 34, T0 + 36, T0 + 38, T0 + 40]);

  // Outside retention: points that exist plus available_from, not an error.
  const oldRaw = env.get({ action: 'range', from: String(T0 - 4 * 86400), to: String(T0 - 4 * 86400 + 600), downsample: 'raw' });
  assert.equal(oldRaw.ok, true);
  assert.deepEqual(oldRaw.data.points, []);
  assert.equal(oldRaw.data.available_from, G.availableFrom(env.clock.now, 3));
  const oldBucket = env.get({ action: 'range', from: String(T0 - 200 * 86400), to: String(T0), downsample: '1h' });
  assert.equal(oldBucket.data.available_from, G.availableFrom(env.clock.now, 120));

  // Late reading for an aggregated minute: stored raw, aggregate unchanged.
  const lateTs = T0 + 61; // minute T0+60 is below the watermark
  assert.ok(lateTs < wm);
  const late = env.post({ token: TOKEN, readings: [reading(0, { ts: lateTs, boot_id: 'cafe0001', load_p: 80 })], events: [] });
  assert.equal(late.data.readings.accepted, 1);
  const rawLate = env.get({ action: 'range', from: String(T0 + 60), to: String(T0 + 62), downsample: 'raw' });
  assert.ok(rawLate.data.points.some((p) => p.load_p === 80));
  const minute = env.get({ action: 'range', from: String(T0 + 60), to: String(T0 + 120), downsample: '1m', device_id: 'em-proto-01' });
  assert.equal(minute.data.points.length, 1);
  assert.equal(minute.data.points[0].n, 30);
  G.aggregateTrigger();
  assert.equal(env.sheet('readings_1m').dataRows().filter((r) => r[0] === T0 + 60).length, 1);
});

test('doGet kosong: latest null, range tanpa titik', () => {
  const env = setupEnv(T0);
  const latest = env.get({ action: 'latest' });
  assert.deepEqual(latest.data, { reading: null, received_at: null });
  const range = env.get({ action: 'range' });
  assert.equal(range.ok, true);
  assert.deepEqual(range.data, { device_id: null, from: T0 - 3600, to: T0, downsample: 'raw', bucket_s: 0, points: [] });
  const ev = env.get({ action: 'events' });
  assert.deepEqual(ev.data, { events: [], has_more: false });
});

function loadThreeHours(env) {
  const total = 5400; // 3 h at 2 s
  for (let start = 0; start < total; start += 500) {
    const readings = [];
    for (let i = start; i < Math.min(total, start + 500); i++) readings.push(reading(i));
    env.clock.now = readings[readings.length - 1].ts + 5;
    const res = env.post({ token: TOKEN, readings, events: [] });
    assert.equal(res.data.readings.accepted, readings.length);
  }
  return total;
}

test('latest, range raw dan bucket, agregasi trigger, cache', () => {
  const env = setupEnv(T0);
  const G = env.G;
  const total = loadThreeHours(env);
  const last = reading(total - 1);

  const latest = env.get({ action: 'latest' });
  assert.deepEqual(latest.data.reading, last);
  assert.equal(latest.data.received_at, last.ts + 5);
  assert.equal(latest.meta.cached, false);
  assert.equal(env.get({ action: 'latest' }).meta.cached, true);
  // New data invalidates the latest cache.
  env.clock.now = last.ts + 7;
  env.post({ token: TOKEN, readings: [reading(total)], events: [] });
  const latest2 = env.get({ action: 'latest' });
  assert.equal(latest2.meta.cached, false);
  assert.equal(latest2.data.reading.seq, total);
  assert.equal(env.get({ action: 'latest', device_id: 'em-other-01' }).data.reading, null);

  // Raw: last hour by default, sorted ascending, exact original values.
  const raw = env.get({ action: 'range' });
  assert.equal(raw.data.device_id, 'em-proto-01');
  assert.equal(raw.data.downsample, 'raw');
  assert.equal(raw.data.bucket_s, 0);
  assert.ok(raw.data.points.length > 1700);
  assert.deepEqual(raw.data.points.map((p) => p.ts), [...raw.data.points.map((p) => p.ts)].sort((a, b) => a - b));
  assert.equal(raw.data.points[0].n, 1);
  // Large response is cached in chunks.
  const rawAgain = env.get({ action: 'range' });
  assert.equal(rawAgain.meta.cached, true);
  assert.deepEqual(rawAgain.data, raw.data);

  // Bucketed before aggregation: computed from readings only.
  const q = { action: 'range', from: String(T0), to: String(T0 + 3 * 3600), downsample: '1m' };
  const before = env.get(q);
  assert.equal(before.data.points.length, 180);
  assert.equal(before.data.points[0].n, 30);

  // Aggregation trigger: settled minutes go to readings_1m, watermark moves.
  env.clock.now = T0 + 3 * 3600 + 1200 + 60;
  G.aggregateTrigger();
  const wm = Number(env.props.get('AGG_WATERMARK'));
  assert.equal(wm, Math.floor((env.clock.now - 1200) / 60) * 60);
  const minuteRows = env.sheet('readings_1m').dataRows();
  assert.equal(minuteRows.length, (wm - T0) / 60);
  assert.equal(minuteRows[0][0], T0);
  assert.equal(minuteRows[0][3], 30);
  // Running again does not duplicate.
  G.aggregateTrigger();
  assert.equal(env.sheet('readings_1m').dataRows().length, minuteRows.length);

  // Same query after aggregation (cache bypassed with a different key) gives the same points.
  const after = env.get({ ...q, downsample: '1m', device_id: 'em-proto-01' });
  assert.deepEqual(after.data.points, before.data.points);
  const coarse = env.get({ ...q, downsample: '15m' });
  assert.equal(coarse.data.bucket_s, 900);
  assert.equal(coarse.data.points.length, 12);
  assert.equal(coarse.data.points[0].n, 450);
  const direct = plain(G.aggregatePoints(Array.from({ length: total }, (_, i) => G.telemetryToPoint(reading(i))), 900).map(G.roundPoint));
  assert.deepEqual(coarse.data.points, direct);

  // RANGE_TOO_LARGE for raw counts actual readings.
  G.MAX_RANGE_POINTS = 1000;
  assertError(env.get({ action: 'range', from: String(T0), to: String(T0 + 3600), downsample: 'raw' }), 'RANGE_TOO_LARGE');
  G.MAX_RANGE_POINTS = 6000;
});

test('events dan export_csv', () => {
  const env = setupEnv(T0 + 600);
  const names = ['event.boot.json', 'event.utility-down.json', 'event.ats-transfer.json', 'event.utility-restored.json'];
  const events = names.map((n, i) => ({ ...fixture('valid/' + n), ts: T0 + 100 + i * 10, seq: i, detail: i === 1 ? 'a, "b"' : fixture('valid/' + n).detail }));
  env.post({ token: TOKEN, readings: [reading(0), reading(1), reading(2)], events });

  const all = env.get({ action: 'events' });
  assert.equal(all.ok, true);
  assert.deepEqual(all.data.events.map((e) => e.seq), [3, 2, 1, 0]);
  const first = all.data.events[3];
  assert.equal(first.severity, 'info');
  assert.equal(first.received_at, T0 + 600);
  const { severity, received_at, ...asSent } = first;
  assert.deepEqual(asSent, events[0]);
  const page = env.get({ action: 'events', limit: '2' });
  assert.equal(page.data.has_more, true);
  assert.equal(page.data.events.length, 2);
  const filtered = env.get({ action: 'events', type: 'utility_down', device_id: 'em-proto-01' });
  assert.deepEqual(filtered.data.events.map((e) => e.type), ['utility_down']);
  assert.equal(env.get({ action: 'events' }).meta.cached, true);

  const csvR = env.get({ action: 'export_csv', from: String(T0), to: String(T0 + 60), downsample: 'raw' });
  assert.equal(csvR.ok, true);
  assert.equal(csvR.data.content_type, 'text/csv');
  assert.equal(csvR.data.rows, 3);
  assert.equal(csvR.data.filename, 'energy-readings-em-proto-01-20261115T0000Z-20261115T0001Z.csv');
  const lines = csvR.data.csv.split('\r\n');
  assert.equal(lines[0], env.G.CSV_READINGS_HEADER.join(','));
  assert.equal(lines.length, 5); // header + 3 rows + trailing empty
  assert.equal(lines[1].split(',')[1], '2026-11-15T00:00:00Z');
  assert.equal(lines[1].split(',')[2], '2026-11-15 07:00:00');

  const csvDefault = env.get({ action: 'export_csv' });
  assert.equal(csvDefault.data.rows, 1); // default 24 h, auto = 1m: one minute bucket

  const other = { ...fixture('valid/event.boot.json'), device_id: 'em-sim-01', boot_id: 'abcdef01', ts: T0 + 500, seq: 0, detail: '-> mulai' };
  env.post({ token: TOKEN, readings: [], events: [other] });
  assert.equal(env.get({ action: 'events' }).data.events[0].detail, '-> mulai'); // JSON: apostrophe removed

  // kind=events without device_id: all devices, filename "all", from/to not aligned.
  const csvE = env.get({ action: 'export_csv', kind: 'events', from: String(T0 + 30), to: String(T0 + 590), downsample: 'nope' });
  assert.equal(csvE.ok, true);
  assert.equal(csvE.data.rows, 5);
  assert.equal(csvE.data.filename, 'energy-events-all-20261115T0000Z-20261115T0009Z.csv');
  const lastLine = csvE.data.csv.split('\r\n')[5];
  assert.ok(lastLine.includes(",'-> mulai,"), lastLine); // CSV: sanitized again, single apostrophe
  const csvOne = env.get({ action: 'export_csv', kind: 'events', device_id: 'em-sim-01' });
  assert.equal(csvOne.data.rows, 1);
  assert.match(csvOne.data.filename, /^energy-events-em-sim-01-/);
  // kind=readings with no data at all: "all".
  const empty = setupEnv(T0);
  const csvNone = empty.get({ action: 'export_csv' });
  assert.equal(csvNone.data.rows, 0);
  assert.match(csvNone.data.filename, /^energy-readings-all-/);
  assert.ok(csvNone.data.filename.endsWith('Z.csv'));
  const elines = csvE.data.csv.split('\r\n');
  assert.equal(elines[0], env.G.CSV_EVENTS_HEADER.join(','));
  assert.ok(elines[1].startsWith(String(T0 + 100)));
  assert.ok(elines[2].includes('"a, ""b"""'));
});

test('retensi: data mentah lama dihapus setelah teragregasi, readings_1m diarsip, dedup dipangkas', () => {
  const env = setupEnv(T0);
  const G = env.G;
  loadThreeHours(env);
  const rawCount = env.sheet('readings').dataRows().length;

  // Before aggregation, nothing is deleted even when the data is older than 3 days.
  env.props.set('AGG_WATERMARK', String(T0));
  env.clock.now = T0 + 4 * 86400;
  G.runRetention_(Date.now() + 60000);
  assert.equal(env.sheet('readings').dataRows().length, rawCount);

  // Daily trigger: aggregates first, then deletes rows older than 3 days below the watermark.
  env.props.delete('AGG_WATERMARK');
  env.props.set('AGG_RETENTION_DAYS', '2');
  G.retentionTrigger();
  assert.equal(env.sheet('readings').dataRows().length, 0);
  const archived = [...env.created.values()];
  assert.equal(archived.length, 1);
  assert.equal(archived[0].name, 'energy-monitor-archive-readings_1m-2026-11');
  assert.equal(archived[0].getSheetByName('readings_1m').dataRows().length, 180);
  assert.equal(env.sheet('readings_1m').dataRows().length, 0);
  assert.ok(env.props.get('ARCHIVE_1M_2026_11'));
  // Dedup stream idle for 4 days was pruned.
  assert.equal([...env.props.keys()].filter((k) => k.startsWith('dd|')).length, 0);

  // Writes still work after all rows were deleted.
  env.clock.now = T0 + 4 * 86400 + 10;
  const res = env.post({ token: TOKEN, readings: [reading(0, { ts: env.clock.now - 2, boot_id: 'aaaabbbb' })], events: [] });
  assert.equal(res.data.readings.accepted, 1);
  assert.equal(env.sheet('readings').dataRows().length, 1);
});

test('cache latest: dua doPost dalam milidetik yang sama tetap mengganti generasi (R-01)', (t) => {
  const env = setupEnv(T0 + 10);
  const realNow = Date.now;
  const frozen = realNow();
  Date.now = () => frozen; // every call in this test sees the same millisecond
  t.after(() => { Date.now = realNow; });
  env.post({ token: TOKEN, readings: [reading(0)], events: [] });
  assert.equal(env.get({ action: 'latest' }).data.reading.seq, 0);
  assert.equal(env.get({ action: 'latest' }).meta.cached, true);
  env.post({ token: TOKEN, readings: [reading(1)], events: [] });
  const after = env.get({ action: 'latest' });
  assert.equal(after.meta.cached, false);
  assert.equal(after.data.reading.seq, 1);
});

test('doPost: setProperties gagal setelah baris tertulis tetap ok, tanpa siklus retry (T-02)', () => {
  const env = setupEnv(T0 + 60);
  const store = env.G.PropertiesService.getScriptProperties();
  const original = store.setProperties;
  let failures = 0;
  store.setProperties = () => { failures++; throw new Error('Service invoked too many times: properties'); };
  const errors = [];
  const realError = console.error;
  console.error = (m) => errors.push(String(m));
  let res;
  try {
    const body = { token: TOKEN, readings: [reading(0), reading(1)], events: [] };
    // A bridge resends only while the response is retryable; ok means the batch is dropped.
    let attempts = 0;
    do {
      res = env.post(body);
      attempts++;
    } while ((!res.ok && res.error.retryable) && attempts < 5);
    assert.equal(attempts, 1);
  } finally {
    store.setProperties = original;
    console.error = realError;
  }
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.data.readings.accepted, 2);
  assert.equal(failures, 1);
  assert.equal(env.sheet('readings').dataRows().length, 2);
  assert.ok(errors.some((m) => /dedup/.test(m)));
  // Cache generation still moved, so latest shows the stored row.
  assert.equal(env.get({ action: 'latest' }).data.reading.seq, 1);
});

test('doPost: aliran dedup dipangkas saat mendekati batas', () => {
  const env = setupEnv(T0 + 60);
  const G = env.G;
  for (let i = 0; i < G.DEDUP_POST_PRUNE_AT; i++) {
    env.props.set('dd|telemetry|em-old-' + String(i).padStart(4, '0') + '|00000000', JSON.stringify({ u: T0 - 1000 + i, r: [[0, 1]] }));
  }
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (m) => warnings.push(String(m));
  let res;
  try {
    res = env.post({ token: TOKEN, readings: [reading(0)], events: [] });
  } finally {
    console.warn = realWarn;
  }
  assert.equal(res.ok, true);
  const dd = [...env.props.keys()].filter((k) => k.startsWith('dd|'));
  assert.equal(dd.length, G.DEDUP_POST_PRUNE_TO);
  assert.ok(dd.includes('dd|telemetry|em-proto-01|' + reading(0).boot_id));
  assert.ok(!dd.includes('dd|telemetry|em-old-0000|00000000'), 'tertua dibuang');
  assert.ok(warnings.some((m) => /dipangkas/.test(m)));
});
