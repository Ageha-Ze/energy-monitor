import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import addFormats from 'ajv-formats';
import Ajv2020Module from 'ajv/dist/2020.js';
import {
  createValidator,
  checkTsWindow,
  dedupKey,
  sanitizeCell,
  unsanitizeCell,
  alignRange,
  API_ERROR_RETRYABLE,
  ROUTE_ERROR_RETRYABLE,
  ROUTE_ERROR_HTTP_STATUS,
  isValidTopicPrefix,
  topicsFor,
  kindFromTopic,
  EVENT_TYPES,
  EVENT_SEVERITY,
  telemetrySchema,
  eventSchema,
  statusSchema,
  TS_MAX_PAST_S,
  TS_MAX_FUTURE_S,
} from '../index.js';
import * as keys from './types.check.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = join(root, 'fixtures');
const manifest = JSON.parse(readFileSync(join(fixturesDir, 'manifest.json'), 'utf8'));
const NOW = manifest.reference_now;

// Strict Ajv with formats, to prove the schemas compile cleanly under strict mode.
const Ajv2020 = Ajv2020Module.default ?? Ajv2020Module;
const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);
const { validate, validateRaw } = createValidator({ ajv });

test('every fixture file is listed in manifest.json', () => {
  const listed = new Set(manifest.cases.map((c) => c.file));
  for (const sub of ['valid', 'invalid']) {
    for (const f of readdirSync(join(fixturesDir, sub))) {
      assert.ok(listed.has(`${sub}/${f}`), `fixture ${sub}/${f} missing from manifest`);
    }
  }
});

for (const c of manifest.cases) {
  test(`fixture ${c.file} -> ${c.expect}`, () => {
    const text = readFileSync(join(fixturesDir, c.file), 'utf8');
    const res = c.file.endsWith('.txt')
      ? validateRaw(c.kind, text, { nowS: NOW })
      : validate(c.kind, JSON.parse(text), { nowS: NOW });
    if (c.expect === 'valid') {
      assert.equal(res.ok, true, `expected valid, got ${res.code}: ${res.message}`);
    } else {
      assert.equal(res.ok, false, 'expected invalid, but passed');
      assert.equal(res.code, c.expect, `expected ${c.expect}, got ${res.code}: ${res.message}`);
    }
  });
}

test('valid fixtures cover every event type', () => {
  const seen = new Set();
  for (const c of manifest.cases) {
    if (c.kind === 'event' && c.expect === 'valid') {
      seen.add(JSON.parse(readFileSync(join(fixturesDir, c.file), 'utf8')).type);
    }
  }
  assert.deepEqual([...seen].sort(), [...EVENT_TYPES].sort());
});

test('checkTsWindow boundaries', () => {
  assert.equal(checkTsWindow(NOW, NOW), null);
  assert.equal(checkTsWindow(NOW - TS_MAX_PAST_S, NOW), null);
  assert.equal(checkTsWindow(NOW + TS_MAX_FUTURE_S, NOW), null);
  assert.equal(checkTsWindow(NOW - TS_MAX_PAST_S - 1, NOW).code, 'TS_TOO_OLD');
  assert.equal(checkTsWindow(NOW + TS_MAX_FUTURE_S + 1, NOW).code, 'TS_IN_FUTURE');
  assert.equal(checkTsWindow(NOW - 5000, NOW, { maxPastS: 6000 }), null);
});

test('ts window is skipped for status and when checkTs=false', () => {
  const old = JSON.parse(readFileSync(join(fixturesDir, 'invalid/telemetry.ts-too-old.json'), 'utf8'));
  assert.equal(validate('telemetry', old, { nowS: NOW, checkTs: false }).ok, true);
  const online = JSON.parse(readFileSync(join(fixturesDir, 'valid/status.online.json'), 'utf8'));
  assert.equal(validate('status', online, { nowS: NOW + 86400 * 30 }).ok, true);
});

test('validateRaw accepts bytes', () => {
  const text = readFileSync(join(fixturesDir, 'valid/telemetry.utility-normal.json'));
  assert.equal(validateRaw('telemetry', new Uint8Array(text), { nowS: NOW }).ok, true);
});

test('dedupKey separates kinds and boots', () => {
  const m = { device_id: 'em-proto-01', boot_id: '3fa92c10', seq: 5 };
  assert.equal(dedupKey('telemetry', m), 'telemetry|em-proto-01|3fa92c10|5');
  assert.notEqual(dedupKey('telemetry', m), dedupKey('event', m));
  assert.notEqual(dedupKey('telemetry', m), dedupKey('telemetry', { ...m, boot_id: '00000001' }));
});

test('sanitizeCell', () => {
  for (const s of ['=1+1', '+62', '-5', '@SUM(A1)', '\tx', '\rx']) assert.equal(sanitizeCell(s), `'${s}`);
  for (const s of ['abc', '', "'=x", 'utility->battery']) assert.equal(sanitizeCell(s), s);
  assert.equal(sanitizeCell(-5), -5);
  assert.equal(sanitizeCell(null), null);
  assert.equal(sanitizeCell(true), true);
});

test('unsanitizeCell reverses sanitizeCell only for guarded values', () => {
  for (const s of ['=1+1', '+62', '-5', '@SUM(A1)', 'abc', '', 'utility->battery']) {
    assert.equal(unsanitizeCell(sanitizeCell(s)), s);
  }
  assert.equal(unsanitizeCell("'abc"), "'abc");
  assert.equal(unsanitizeCell(7), 7);
  assert.equal(unsanitizeCell(null), null);
});

test('alignRange widens bucketed ranges to whole buckets, raw unchanged', () => {
  assert.deepEqual(alignRange(1794704430, 1794708010, 60), { from: 1794704400, to: 1794708060 });
  assert.deepEqual(alignRange(1794704400, 1794708000, 60), { from: 1794704400, to: 1794708000 });
  assert.deepEqual(alignRange(1794704430, 1794708010, 3600), { from: 1794704400, to: 1794711600 });
  assert.deepEqual(alignRange(1794704430, 1794708010, 0), { from: 1794704430, to: 1794708010 });
});

test('error code tables cover the TypeScript unions', () => {
  assert.deepEqual(Object.keys(API_ERROR_RETRYABLE).sort(), Object.keys(keys.API_ERROR_CODE_SET).sort());
  assert.deepEqual(Object.keys(ROUTE_ERROR_RETRYABLE).sort(), Object.keys(keys.ROUTE_ERROR_CODE_SET).sort());
  assert.deepEqual(Object.keys(ROUTE_ERROR_HTTP_STATUS).sort(), Object.keys(keys.ROUTE_ERROR_CODE_SET).sort());
  assert.equal(ROUTE_ERROR_RETRYABLE.UPSTREAM_UNAVAILABLE, true);
  assert.equal(Object.hasOwn(API_ERROR_RETRYABLE, 'UPSTREAM_UNAVAILABLE'), false);
});

test('topic prefix rules', () => {
  const p = 'emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a';
  assert.ok(isValidTopicPrefix(p));
  assert.deepEqual(topicsFor(p), { telemetry: `${p}/telemetry`, event: `${p}/event`, status: `${p}/status` });
  assert.equal(kindFromTopic(p, `${p}/event`), 'event');
  assert.equal(kindFromTopic(p, `${p}/event/x`), null);
  assert.equal(kindFromTopic(p, 'other/telemetry'), null);
  for (const bad of ['emon/short', 'emon', '/emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a', 'emon/3F9C2A7BE41D4C0A9B8E7F6A5D4C3B2A', 'emon/#', 'a/b/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a']) {
    assert.equal(isValidTopicPrefix(bad), false, bad);
  }
  assert.throws(() => topicsFor('bad'));
});

test('EVENT_TYPES and EVENT_SEVERITY match the schema enum', () => {
  assert.deepEqual(EVENT_TYPES, eventSchema.properties.type.enum);
  assert.deepEqual(Object.keys(EVENT_SEVERITY).sort(), [...EVENT_TYPES].sort());
  assert.deepEqual(Object.keys(keys.EVENT_TYPE_SET).sort(), [...EVENT_TYPES].sort());
});

test('TypeScript key sets match schema properties and required lists', () => {
  const same = (tsKeys, schemaObj, label) => {
    const props = Object.keys(schemaObj.properties).sort();
    assert.deepEqual(Object.keys(tsKeys).sort(), props, `${label}: properties`);
    assert.deepEqual([...schemaObj.required].sort(), props, `${label}: all properties required`);
    assert.equal(schemaObj.additionalProperties, false, `${label}: additionalProperties`);
  };
  const tp = telemetrySchema.properties;
  same(keys.TELEMETRY_KEYS, telemetrySchema, 'telemetry');
  same(keys.UTILITY_KEYS, tp.utility, 'utility');
  same(keys.BATTERY_KEYS, tp.battery, 'battery');
  same(keys.ALARM_KEYS, tp.alarms, 'alarms');
  same(keys.EVENT_KEYS, eventSchema, 'event');
  same(keys.SNAPSHOT_KEYS, eventSchema.properties.snapshot, 'snapshot');
  same(keys.STATUS_ONLINE_KEYS, statusSchema.$defs.online, 'status online');
  same(keys.STATUS_OFFLINE_KEYS, statusSchema.$defs.offline, 'status offline');
});
