'use strict';
// Paritas: Lib.gs dan schema/contract-core.js harus memberi hasil identik pada semua fixture.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadLib, fixture, fixtureText, manifest, plain, ROOT } = require('./helpers/load');

const G = loadLib();
let core;
test.before(async () => {
  core = await import(pathToFileURL(path.join(ROOT, '..', 'schema', 'contract-core.js')).href);
});

const NOW = manifest().reference_now;

for (const c of manifest().cases) {
  test(`parity fixture ${c.file}`, () => {
    const isText = c.file.endsWith('.txt');
    const NOW = c.now ?? manifest().reference_now;
    const run = (m) => {
      if (c.kind === 'gateway') {
        return isText ? m.normalizeGatewayRaw(fixtureText(c.file), { nowS: NOW }) : m.normalizeGatewayPayload(fixture(c.file), { nowS: NOW });
      }
      return m.normalizePostBody(fixture(c.file), { nowS: NOW });
    };
    const a = plain(run(G));
    const b = plain(run(core));
    assert.deepEqual(a, b);
    if (c.expect === 'valid') assert.equal(a.ok, true);
    else assert.equal(a.code, c.expect);
  });
}

test('parity extra: bersarang dan melebihi batas', () => {
  const p = fixture('valid/gateway.nested-extra.json');
  for (const x of [p, { ...p, pm: { note: 'x'.repeat(5000) } }, { ...p, pzem: {}, pm: {} }]) {
    assert.deepEqual(plain(G.normalizeGatewayPayload(x, { nowS: NOW })), plain(core.normalizeGatewayPayload(x, { nowS: NOW })));
  }
});

test('parity deriveEvents fixtures dan hasil yang diharapkan', () => {
  for (const c of fixture('derive/events.json').cases) {
    const a = plain(G.deriveEvents(c.prev, c.curr, c.state || null));
    const b = plain(core.deriveEvents(c.prev, c.curr, c.state || null));
    assert.deepEqual(a, b, c.name);
    assert.deepEqual(a.events.map((e) => ({ type: e.type, room: e.room, severity: e.severity })), c.expect, c.name);
  }
});

test('parity deriveEvents histeresis dengan state berantai', () => {
  for (const c of fixture('derive/hysteresis.json').cases) {
    let sa = null, sb = null, prev = null;
    for (const s of c.steps) {
      const a = plain(G.deriveEvents(prev, s.reading, sa));
      const b = plain(core.deriveEvents(prev, s.reading, sb));
      assert.deepEqual(a, b, c.name);
      sa = a.events && G.deriveEvents(prev, s.reading, sa).state;
      sb = core.deriveEvents(prev, s.reading, sb).state;
      const types = a.events.filter((e) => e.room === 1 && /^room_hot/.test(e.type)).map((e) => e.type);
      assert.deepEqual(types, s.expect, `${c.name} ${s.reading.ts_wib}`);
      prev = s.reading;
    }
    assert.equal(sa.hot[0], c.final_hot_room1, c.name);
  }
});

test('parity isFrozen', () => {
  for (const c of fixture('derive/frozen.json').cases) {
    assert.equal(G.isFrozen(c.readings, c.minSpanS), core.isFrozen(c.readings, c.minSpanS), c.name);
    assert.equal(G.isFrozen(c.readings, c.minSpanS), c.expect, c.name);
  }
});

test('parity pembantu: waktu, resolusi, rentang, sanitasi, kunci dedup', () => {
  for (const t of ['2026-12-20 15:54:05', '2026-02-30 10:00:00', '1970-01-01 07:00:00', 'x', null]) {
    assert.equal(G.parseWibTimestamp(t), core.parseWibTimestamp(t));
  }
  for (const s of [0, NOW, 1797742800, 1830000000]) assert.equal(G.formatWib(s), core.formatWib(s));
  for (const span of [60, 7200, 7201, 43200, 43201, 259200, 259201, 1209600, 1209601, 7776000]) {
    assert.equal(G.resolveResolution('auto', 0, span), core.resolveResolution('auto', 0, span));
  }
  assert.equal(G.resolveResolution('1m', 0, 99999999), core.resolveResolution('1m', 0, 99999999));
  for (const b of [0, 60, 300, 900, 3600]) assert.deepEqual(G.alignRange(1000001, 1003601, b), core.alignRange(1000001, 1003601, b));
  for (const s of ['=SUM(A1)', '+1', '-2', '@x', '\tx', '\rx', 'abc', "'=x", '', 12, null, true]) {
    assert.equal(G.sanitizeCell(s), core.sanitizeCell(s));
    assert.equal(G.unsanitizeCell(G.sanitizeCell(s)), core.unsanitizeCell(core.sanitizeCell(s)));
  }
  assert.equal(G.dedupKey({ ts_wib: 'abc' }), core.dedupKey({ ts_wib: 'abc' }));
  assert.deepEqual(plain(G.checkTsWindow(NOW + 61, NOW)), plain(core.checkTsWindow(NOW + 61, NOW)));
  assert.deepEqual(plain(G.checkTsWindow(NOW - 8 * 86400, NOW)), plain(core.checkTsWindow(NOW - 8 * 86400, NOW)));
  assert.equal(G.checkTsWindow(NOW, NOW), core.checkTsWindow(NOW, NOW));
});

test('parity konstanta dan kolom', () => {
  const names = ['SCHEMA_VERSION', 'FAN_ON_C', 'FAN_OFF_C', 'HOT_ON_C', 'HOT_OFF_C', 'PLN_MIN_V', 'PLN_DOWN_READINGS', 'SENSOR_MIN_C', 'TS_MAX_FUTURE_S', 'POST_MAX_PAST_S', 'MAX_POST_ITEMS', 'MAX_PAYLOAD_BYTES',
    'MAX_POST_BODY_BYTES', 'FROZEN_MIN_SPAN_S', 'WIB_OFFSET_S', 'DOWNSAMPLE_VALUES', 'DOWNSAMPLE_BUCKET_S', 'MAX_RANGE_S',
    'MAX_RANGE_ROWS', 'DEFAULT_EVENT_LIMIT', 'MAX_EVENT_LIMIT', 'EVENT_TYPES', 'EVENT_SEVERITY', 'READING_COLUMNS',
    'READING_1M_COLUMNS', 'EVENT_COLUMNS', 'SHEET_NAMES', 'API_ERROR_RETRYABLE'];
  for (const n of names) assert.deepEqual(plain(G[n]), plain(core[n]), n);
});
