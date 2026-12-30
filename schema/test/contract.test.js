import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import addFormats from 'ajv-formats';
import Ajv2020Module from 'ajv/dist/2020.js';
import * as contract from '../index.js';
import * as core from '../contract-core.js';
import * as keys from './types.check.ts';

const {
  createValidator, parseWibTimestamp, formatWib, normalizeGatewayPayload, normalizeGatewayRaw, normalizePostBody,
  initialEventState, effectiveFan, dedupKey, isFrozen, deriveEvents, checkTsWindow, resolveResolution, alignRange,
  sanitizeCell, unsanitizeCell, EVENT_TYPES, EVENT_SEVERITY, gatewayTelemetrySchema, readingSchema, eventSchema,
  API_ERROR_RETRYABLE, ROUTE_ERROR_RETRYABLE, ROUTE_ERROR_HTTP_STATUS, TS_MAX_FUTURE_S, POST_MAX_PAST_S,
  MAX_POST_ITEMS, DOWNSAMPLE_VALUES, READING_COLUMNS, EVENT_COLUMNS, READING_1M_COLUMNS,
} = contract;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fx = join(root, 'fixtures');
const read = (f) => readFileSync(join(fx, f), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const NOW = manifest.reference_now;

const Ajv2020 = Ajv2020Module.default ?? Ajv2020Module;
const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);
const { validate, validateRaw } = createValidator({ ajv });

test('index.js re-exports contract-core.js and core has no ajv import', () => {
  for (const k of Object.keys(core)) assert.equal(contract[k], core[k], k);
  const src = readFileSync(join(root, 'contract-core.js'), 'utf8');
  assert.equal(/from\s+['"]ajv/.test(src), false);
});

test('every fixture file is listed in manifest.json', () => {
  const listed = new Set(manifest.cases.map((c) => c.file));
  for (const sub of ['valid', 'invalid']) {
    for (const f of readdirSync(join(fx, sub))) assert.ok(listed.has(`${sub}/${f}`), `${sub}/${f} missing from manifest`);
  }
  for (const f of listed) assert.ok(read(f).length > 0, f);
});

// JSON Schema (ajv) dan normalizer manual harus memberi hasil sama untuk semua fixture.
for (const c of manifest.cases) {
  test(`fixture ${c.file} -> ${c.expect} (ajv and manual agree)`, () => {
    const text = read(c.file);
    const isText = c.file.endsWith('.txt');
    const NOW = c.now ?? manifest.reference_now;
    const a = isText ? validateRaw(c.kind, text, { nowS: NOW }) : validate(c.kind, JSON.parse(text), { nowS: NOW });
    let m;
    if (c.kind === 'gateway') {
      m = isText ? normalizeGatewayRaw(text, { nowS: NOW }) : normalizeGatewayPayload(JSON.parse(text), { nowS: NOW });
    } else {
      m = normalizePostBody(JSON.parse(text), { nowS: NOW });
    }
    if (c.expect === 'valid') {
      assert.equal(a.ok, true, `ajv: ${a.code} ${a.message}`);
      assert.equal(m.ok, true, `manual: ${m.code} ${JSON.stringify(m.errors)}`);
      if (c.kind === 'post-body') {
        const items = Array.isArray(JSON.parse(text)) ? JSON.parse(text) : [JSON.parse(text)];
        assert.equal(m.results.length, items.length);
        items.forEach((it, i) => {
          assert.equal(m.results[i].ok, true);
          assert.equal(validate('gateway', it, { nowS: NOW }).ok, true);
        });
      } else {
        assert.equal(validate('reading', m.reading).ok, true, 'reading matches reading schema');
      }
    } else {
      assert.equal(a.ok, false, 'ajv accepted an invalid fixture');
      assert.equal(m.ok, false, 'manual accepted an invalid fixture');
      assert.equal(a.code, c.expect, `ajv code ${a.code}`);
      assert.equal(m.code, c.expect, `manual code ${m.code}`);
    }
  });
}

test('every error code and top-level-extra rule is covered by fixtures', () => {
  const codes = new Set(manifest.cases.map((c) => c.expect));
  for (const code of ['valid', 'SCHEMA_INVALID', 'INVALID_JSON', 'PAYLOAD_TOO_LARGE', 'TS_IN_FUTURE', 'TS_TOO_OLD']) assert.ok(codes.has(code), code);
});

test('parseWibTimestamp: WIB is UTC+7 without DST', () => {
  assert.equal(parseWibTimestamp('2026-12-20 15:54:05'), NOW);
  assert.equal(parseWibTimestamp('2026-12-20 15:54:05'), Date.parse('2026-12-20T15:54:05+07:00') / 1000);
  assert.equal(parseWibTimestamp('2026-12-20 15:54:05'), Date.parse('2026-12-20T08:54:05Z') / 1000);
  assert.equal(parseWibTimestamp('1970-01-01 07:00:00'), 0);
  assert.equal(parseWibTimestamp('2026-07-01 00:00:00'), Date.parse('2026-06-30T17:00:00Z') / 1000);
  assert.equal(parseWibTimestamp('2028-02-29 23:59:59'), Date.parse('2028-02-29T23:59:59+07:00') / 1000);
  for (const bad of ['2026-02-30 10:00:00', '2027-02-29 10:00:00', '2026-13-01 00:00:00', '2026-12-20 24:00:00', '2026-12-20 11:60:00',
    '2026-12-20T11:49:12', '2026-12-20 11:49', ' 2026-12-20 11:49:12', '', null, 12345]) {
    assert.equal(parseWibTimestamp(bad), null, String(bad));
  }
});

test('formatWib is the inverse of parseWibTimestamp', () => {
  for (const t of ['2026-12-20 15:54:05', '2026-12-31 23:59:59', '2027-01-01 00:00:00', '2028-02-29 06:30:00', '1970-01-01 07:00:00']) {
    assert.equal(formatWib(parseWibTimestamp(t)), t);
  }
  assert.equal(formatWib(0), '1970-01-01 07:00:00');
});

test('normalizeGatewayPayload: real sample 2 gives the expected Reading', () => {
  const r = normalizeGatewayPayload(JSON.parse(read('valid/gateway.real-2026-12-20-1554.json')), { nowS: NOW });
  assert.deepEqual(r.reading, {
    ts: parseWibTimestamp('2026-12-20 15:54:00'), ts_wib: '2026-12-20 15:54:00',
    v: 219.9, i: 0.048, p: 3, e_wh: 74, f: 50, pf: 0.28, pzem_alarm: 0,
    t1: 39.4, h1: 47.4, t2: 37.4, h2: 51.2, t3: 38.2, h3: 50.7,
    k1: 1, k2: 1, k3: 1, mcb: 0, fan1: 0, fan2: 0, fan3: 0, extra: null,
    pm_v: null, pm_i: null, pm_f: null,
  });
});

test('normalizeGatewayPayload: boolean mcb, extras, nulls, k4', () => {
  const bool = normalizeGatewayPayload(JSON.parse(read('valid/gateway.real-2026-12-17-boolean-mcb.json')), { nowS: NOW }).reading;
  assert.equal(bool.mcb, 1);
  assert.equal(bool.t1, 34.7);
  const extra = normalizeGatewayPayload(JSON.parse(read('valid/gateway.unknown-top-level.json')), { nowS: NOW }).reading;
  assert.deepEqual(JSON.parse(extra.extra), { power_meter2: { v: 220.3, p: 150 }, gateway_fw: '1.2' });
  const nul = normalizeGatewayPayload(JSON.parse(read('valid/gateway.sensor-null.json')), { nowS: NOW }).reading;
  assert.equal(nul.t1, null);
  assert.equal(nul.v, null);
  const k4 = normalizeGatewayPayload(JSON.parse(read('valid/gateway.k4-present.json')), { nowS: NOW }).reading;
  assert.equal('k4' in k4, false);
  const closed = normalizeGatewayPayload(JSON.parse(read('valid/gateway.mcb-closed.json')), { nowS: NOW }).reading;
  assert.equal(closed.mcb, 1);
});

test('fan effective rule and dedup key', () => {
  assert.equal(effectiveFan(1, 1), 1);
  assert.equal(effectiveFan(1, 0), 0);
  assert.equal(effectiveFan(0, 1), 0);
  assert.equal(effectiveFan(0, 0), 0);
  const p = JSON.parse(read('valid/gateway.real-2026-12-20-1554.json'));
  p.mcbClosedStatus = 1;
  const r = normalizeGatewayPayload(p, { nowS: NOW }).reading;
  assert.deepEqual([r.fan1, r.fan2, r.fan3], [1, 1, 1]);
  assert.equal(dedupKey(r), '2026-12-20 15:54:00');
});

test('checkTsWindow boundaries', () => {
  assert.equal(checkTsWindow(NOW + TS_MAX_FUTURE_S, NOW), null);
  assert.equal(checkTsWindow(NOW + TS_MAX_FUTURE_S + 1, NOW).code, 'TS_IN_FUTURE');
  assert.equal(checkTsWindow(NOW - POST_MAX_PAST_S, NOW), null);
  assert.equal(checkTsWindow(NOW - POST_MAX_PAST_S - 1, NOW).code, 'TS_TOO_OLD');
});

test('normalize without nowS or with checkTs=false', () => {
  const old = JSON.parse(read('invalid/gateway.timestamp-too-old.json'));
  assert.equal(normalizeGatewayPayload(old, { nowS: NOW, checkTs: false }).ok, true);
  assert.equal(validate('gateway', old, { nowS: NOW, checkTs: false }).ok, true);
  assert.equal(normalizeGatewayPayload(old).ok, false);
});

test('normalizeGatewayRaw accepts bytes', () => {
  const bytes = new Uint8Array(readFileSync(join(fx, 'valid/gateway.real-2026-12-20-1149.json')));
  assert.equal(normalizeGatewayRaw(bytes, { nowS: NOW }).ok, true);
  assert.equal(validateRaw('gateway', bytes, { nowS: NOW }).ok, true);
});

test('top-level unknown properties never invalidate', () => {
  const p = JSON.parse(read('valid/gateway.real-2026-12-20-1149.json'));
  p.anything = { nested: [1, 2, 3] };
  assert.equal(normalizeGatewayPayload(p, { nowS: NOW }).ok, true);
  assert.equal(validate('gateway', p, { nowS: NOW }).ok, true);
});

test('payload 2026-12-25: pzem ringkas dan pm', () => {
  const c = manifest.cases.find((x) => x.file === 'valid/gateway.real-2026-12-25-pm.json');
  const r = normalizeGatewayPayload(JSON.parse(read(c.file)), { nowS: c.now }).reading;
  assert.deepEqual([r.v, r.i, r.f, r.p, r.e_wh, r.pf, r.pzem_alarm], [226.3, 0.051, 50, null, null, null, null]);
  assert.deepEqual([r.pm_v, r.pm_i, r.pm_f, r.extra], [226.1, 0, 0, null]);
  const noPm = normalizeGatewayPayload(JSON.parse(read('valid/gateway.no-pm.json')), { nowS: NOW }).reading;
  assert.deepEqual([noPm.pm_v, noPm.pm_i, noPm.pm_f], [null, null, null]);
});

test('pzem_alarm null: tanpa event dan tanpa flapping', () => {
  const base = { ...JSON.parse(read('derive/events.json')).cases[0].curr, pzem_alarm: 0 };
  const seq = [0, 1, null, null, 1, null, 0, null];
  let prev = null;
  let state = null;
  const got = [];
  for (const pzem_alarm of seq) {
    const curr = { ...base, pzem_alarm };
    const r = deriveEvents(prev, curr, state);
    got.push(...r.events.map((e) => e.type).filter((t) => t.startsWith('pzem')));
    prev = curr;
    state = r.state;
  }
  assert.deepEqual(got, ['pzem_alarm', 'pzem_alarm_cleared']);
});

test('isFrozen: null diabaikan, pm_v dan f ikut dihitung', () => {
  const base = JSON.parse(read('derive/frozen.json')).cases[0].readings[0];
  const make = (a, b) => [{ ...base, ...a, ts: 0 }, { ...base, ...b, ts: 200 }];
  assert.equal(isFrozen(make({ p: null }, {})), true);
  assert.equal(isFrozen(make({ pm_v: 226 }, { pm_v: 227 })), false);
  assert.equal(isFrozen(make({ pm_i: 0 }, { pm_i: 0.1 })), false);
  assert.equal(isFrozen(make({ f: 50 }, { f: 49.9 })), false);
  const empty = Object.fromEntries(['v', 'i', 'p', 'e_wh', 'f', 'pf', 't1', 'h1', 't2', 'h2', 't3', 'h3'].map((k) => [k, null]));
  assert.equal(isFrozen(make(empty, empty)), false);
});

test('kunci tak dikenal di objek bersarang disimpan di extra, kunci pzem/pm yang hilang jadi null', () => {
  const p = JSON.parse(read('valid/gateway.nested-extra.json'));
  const r = normalizeGatewayPayload(p, { nowS: NOW }).reading;
  assert.deepEqual(JSON.parse(r.extra), {
    pzem: { foo: 1 }, pm: { p: 12.5 }, md02: { 4: { temperature: 30 }, 1: { battery: 90 } }, control: { k5: 1 }, gateway_fw: '2.0',
  });
  const empty = normalizeGatewayPayload({ ...p, pzem: {}, pm: {} }, { nowS: NOW });
  assert.equal(validate('gateway', { ...p, pzem: {}, pm: {} }, { nowS: NOW }).ok, true);
  assert.deepEqual([empty.reading.v, empty.reading.i, empty.reading.f, empty.reading.pm_v, empty.reading.pm_i, empty.reading.pm_f], [null, null, null, null, null, null]);
});

test('extra yang melebihi batas dibuang tanpa menolak payload', () => {
  const p = JSON.parse(read('valid/gateway.nested-extra.json'));
  p.pm.note = 'x'.repeat(5000);
  const r = normalizeGatewayPayload(p, { nowS: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.reading.extra, null);
  assert.equal(validate('reading', r.reading).ok, true);
});

// ---- deriveEvents ----
const derive = JSON.parse(read('derive/events.json'));
for (const c of derive.cases) {
  test(`deriveEvents: ${c.name}`, () => {
    const { events: got, state } = deriveEvents(c.prev, c.curr, c.state ?? null);
    assert.equal(state.hot.length, 3);
    assert.deepEqual(got.map(({ type, room, severity }) => ({ type, room, severity })), c.expect);
    for (const e of got) {
      assert.equal(e.ts, c.curr.ts);
      assert.equal(e.ts_wib, c.curr.ts_wib);
      assert.equal(validate('event', e).ok, true, JSON.stringify(e));
      assert.equal(e.detail.includes('\u2014'), false);
    }
  });
}

for (const c of JSON.parse(read('derive/hysteresis.json')).cases) {
  test(`deriveEvents hysteresis: ${c.name}`, () => {
    let prev = null;
    let state = null;
    c.steps.forEach((s, i) => {
      const r = deriveEvents(prev, s.reading, state);
      const got = r.events.filter((e) => e.room === 1 && e.type.startsWith('room_hot')).map((e) => e.type);
      assert.deepEqual(got, s.expect, `step ${i}`);
      prev = s.reading;
      state = r.state;
    });
    assert.equal(state.hot[0], c.final_hot_room1);
  });
}

test('PLN padam dan kembali: sekali per kejadian, null dan 0 dibedakan, bertahan lewat state', () => {
  const base = JSON.parse(read('derive/events.json')).cases[0].curr;
  let prev = null;
  let state = null;
  const types = [220, 0, 0, null, 0, 0, 220, 0, 0, 0, null, 0, 0, null, 0, 221, null, 220].map((pm_v) => {
    const r = deriveEvents(prev, { ...base, pm_v }, state);
    prev = { ...base, pm_v };
    state = r.state;
    for (const e of r.events) assert.equal(validate('event', e).ok, true, JSON.stringify(e));
    return r.events.map((e) => e.type).filter((t) => t.startsWith('pln_')).join();
  });
  // empat kali 0 tidak cukup; yang kelima berurutan baru padam, reading tanpa pm tidak memutus hitungan
  assert.deepEqual(types, ['', '', '', '', '', '', '', '', '', '', '', '', 'pln_down', '', '', 'pln_restored', '', '']);
  assert.deepEqual([state.pln_down, state.pln_low], [undefined, undefined]);
});

test('gateway baru menyala: satu pesan serba 0 tidak memicu alarm dan tidak menghapus alarm panas', () => {
  const base = { ...JSON.parse(read('derive/events.json')).cases[0].curr, k1: 0, k2: 0, k3: 0, mcb: 1, pm_v: 226, t1: 35.5, t2: 31, t3: 31 };
  const zero = { ...base, pm_v: 0, t1: 0, h1: 0, t2: 0, h2: 0, t3: 0, h3: 0 };
  const a = deriveEvents(base, zero, { hot: [true, false, false] });
  assert.deepEqual(a.events, []);
  assert.deepEqual(a.state, { hot: [true, false, false], pln_low: 1 });
  const b = deriveEvents(zero, base, a.state);
  assert.deepEqual(b, { events: [], state: { hot: [true, false, false] } });
});

test('sensor bermasalah: muncul setelah dua reading, hilang saat terbaca lagi', () => {
  const base = { ...JSON.parse(read('derive/events.json')).cases[0].curr, k1: 0, k2: 0, k3: 0, mcb: 1, t1: 31, t2: 31, t3: 31 };
  let prev = null;
  let state = null;
  const got = [31, 0, 0, null, 9.9, 10, 31].map((t2) => {
    const curr = { ...base, t2 };
    const r = deriveEvents(prev, curr, state);
    prev = curr;
    state = r.state;
    for (const e of r.events) assert.equal(validate('event', e).ok, true, JSON.stringify(e));
    return r.events.map((e) => `${e.type}${e.room}`).join();
  });
  assert.deepEqual(got, ['', '', 'sensor_fault2', '', '', 'sensor_restored2', '']);
  assert.equal(state.fault, undefined);
});

test('initialEventState and explicit state', () => {
  const base = JSON.parse(read('derive/events.json')).cases[0].curr;
  const hotR = { ...base, t2: 36 };
  assert.deepEqual(initialEventState(hotR).hot, [false, true, false]);
  assert.deepEqual(initialEventState({ ...base, t1: null }).hot, [false, false, false]);
  // state eksplisit mengalahkan prev: ruang 1 sudah hot, 35.5 -> 36.2 tidak menerbitkan event
  const r = deriveEvents({ ...base, t1: 35.5 }, { ...base, t1: 36.2 }, { hot: [true, false, false] });
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.state.hot, [true, false, false]);
});

test('deriveEvents fixtures cover every event type', () => {
  const seen = new Set(derive.cases.flatMap((c) => c.expect.map((e) => e.type)));
  assert.deepEqual([...seen].sort(), [...EVENT_TYPES].sort());
});

// ---- isFrozen ----
for (const c of JSON.parse(read('derive/frozen.json')).cases) {
  test(`isFrozen: ${c.name}`, () => assert.equal(isFrozen(c.readings, c.minSpanS), c.expect));
}
test('isFrozen default minSpanS is 120', () => {
  const f = JSON.parse(read('derive/frozen.json')).cases;
  assert.equal(isFrozen(f[0].readings), true);
  assert.equal(isFrozen(f[1].readings), false);
});

// ---- misc ----
test('resolveResolution and alignRange', () => {
  assert.equal(resolveResolution('1m', 0, 99999999), '1m');
  assert.equal(resolveResolution('auto', 0, 3600), 'raw');
  assert.equal(resolveResolution(undefined, 0, 6 * 3600), '1m');
  assert.equal(resolveResolution('auto', 0, 2 * 86400), '5m');
  assert.equal(resolveResolution('auto', 0, 10 * 86400), '15m');
  assert.equal(resolveResolution('auto', 0, 60 * 86400), '1h');
  assert.deepEqual(alignRange(1794704430, 1794708010, 60), { from: 1794704400, to: 1794708060 });
  assert.deepEqual(alignRange(1794704430, 1794708010, 0), { from: 1794704430, to: 1794708010 });
  assert.deepEqual(DOWNSAMPLE_VALUES, ['auto', 'raw', '1m', '5m', '15m', '1h']);
  assert.equal(MAX_POST_ITEMS, 200);
});

test('sanitizeCell round trip', () => {
  for (const s of ['=1+1', '+62', '-5', '@SUM(A1)', '\tx']) assert.equal(sanitizeCell(s), `'${s}`);
  for (const s of ['=1+1', 'abc', '']) assert.equal(unsanitizeCell(sanitizeCell(s)), s);
  assert.equal(sanitizeCell(-5), -5);
});

test('error code tables cover the TypeScript unions', () => {
  assert.deepEqual(Object.keys(API_ERROR_RETRYABLE).sort(), Object.keys(keys.API_ERROR_CODE_SET).sort());
  assert.deepEqual(Object.keys(ROUTE_ERROR_RETRYABLE).sort(), Object.keys(keys.ROUTE_ERROR_CODE_SET).sort());
  assert.deepEqual(Object.keys(ROUTE_ERROR_HTTP_STATUS).sort(), Object.keys(keys.ROUTE_ERROR_CODE_SET).sort());
});

test('event constants match schema and types', () => {
  assert.deepEqual(EVENT_TYPES, eventSchema.properties.type.enum);
  assert.deepEqual(Object.keys(EVENT_SEVERITY).sort(), [...EVENT_TYPES].sort());
  assert.deepEqual(Object.keys(keys.EVENT_TYPE_SET).sort(), [...EVENT_TYPES].sort());
  assert.equal(EVENT_SEVERITY.mcb_trip, 'critical');
  assert.equal(EVENT_SEVERITY.fan_blocked, 'critical');
  assert.equal(EVENT_SEVERITY.room_hot, 'warning');
  assert.equal(EVENT_SEVERITY.pzem_alarm, 'warning');
});

test('TypeScript key sets match schema properties', () => {
  const sameKeys = (tsKeys, schemaObj, label, requiredAll = true) => {
    const props = Object.keys(schemaObj.properties).sort();
    assert.deepEqual(Object.keys(tsKeys).sort(), props, label);
    if (requiredAll) assert.deepEqual([...schemaObj.required].sort(), props, `${label}: required`);
  };
  const gp = gatewayTelemetrySchema.properties;
  sameKeys(keys.PZEM_KEYS, gp.pzem, 'pzem', false);
  sameKeys(keys.PM_KEYS, gp.pm, 'pm', false);
  assert.equal(gp.pzem.required, undefined);
  assert.equal(gp.pm.required, undefined);
  sameKeys(keys.MD02_KEYS, gatewayTelemetrySchema.$defs.md02Sensor, 'md02');
  sameKeys(keys.CONTROL_KEYS, gp.control, 'control', false);
  assert.deepEqual([...gp.control.required].sort(), ['k1', 'k2', 'k3']);
  sameKeys(keys.READING_KEYS, readingSchema, 'reading');
  sameKeys(keys.EVENT_KEYS, eventSchema, 'event');
  assert.equal(gatewayTelemetrySchema.additionalProperties, true);
  for (const o of [gp.pzem, gp.pm, gp.md02, gp.control, gatewayTelemetrySchema.$defs.md02Sensor]) assert.equal(o.additionalProperties, true);
  for (const o of [readingSchema, eventSchema]) assert.equal(o.additionalProperties, false);
});

test('sheet columns match types', () => {
  // kolom pm_* ditambahkan di ujung sheet, sesudah received_at
  const fields = Object.keys(keys.READING_KEYS).filter((k) => !k.startsWith('pm_'));
  const stored = [...fields, 'received_at', 'pm_v', 'pm_i', 'pm_f'];
  assert.deepEqual(READING_COLUMNS, stored);
  assert.deepEqual(READING_1M_COLUMNS, Object.keys(keys.READING_1M_KEYS));
  assert.deepEqual(EVENT_COLUMNS, [...Object.keys(keys.EVENT_KEYS), 'received_at']);
});
