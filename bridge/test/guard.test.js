// Tests for QA T-01 (allowlist, rate limits, boot_id limit) and S-09 (example prefix rejected).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createDedup } from '../src/dedup.js';
import { createPipeline } from '../src/pipeline.js';
import { loadConfig, describeConfig } from '../src/config.js';
import { createGuard, createLogThrottle } from '../src/guard.js';
import { createBridge } from '../src/bridge.js';
import { createLogger } from '../src/logger.js';

const require = createRequire(import.meta.url);
const fixturesDir = path.dirname(require.resolve('energy-monitor-contract/fixtures/manifest.json'));
const fixture = (name) => JSON.parse(readFileSync(path.join(fixturesDir, name), 'utf8'));
const PREFIX = 'emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a';
const TOKEN = 'test-token-0123456789abcdef0123456789';
const BASE_ENV = { TOPIC_PREFIX: PREFIX, APPS_SCRIPT_URL: 'http://127.0.0.1:8787/exec', APPS_SCRIPT_TOKEN: TOKEN };
const msg = (device_id, boot_id = 'aaaa0001') => ({ device_id, boot_id });

// ---------- config ----------
test('config: rejects the old example prefix and the new invalid placeholder with a clear message', () => {
  assert.throws(
    () => loadConfig({ ...BASE_ENV, TOPIC_PREFIX: 'emon/ganti0dengan0hex0acak0minimal024' }),
    /TOPIC_PREFIX is still the example value/,
  );
  assert.throws(() => loadConfig({ ...BASE_ENV, TOPIC_PREFIX: 'emon/GANTI_DENGAN_HEX_ACAK' }), /TOPIC_PREFIX missing or invalid/);
  // The placeholder in .env.example itself must not pass.
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8').match(/^TOPIC_PREFIX=(.*)$/m)[1];
  assert.throws(() => loadConfig({ ...BASE_ENV, TOPIC_PREFIX: example }), /TOPIC_PREFIX/);
});

test('config: MQTT_URL accepts mqtt, mqtts, ws, wss; rejects others', () => {
  for (const url of ['mqtt://localhost:1883', 'mqtts://broker.hivemq.com:8883', 'wss://broker.hivemq.com:8884/mqtt', 'ws://localhost:8080/mqtt']) {
    assert.equal(loadConfig({ ...BASE_ENV, MQTT_URL: url }).mqttUrl, url);
  }
  assert.throws(() => loadConfig({ ...BASE_ENV, MQTT_URL: 'http://broker.hivemq.com' }), /MQTT_URL/);
  assert.throws(() => loadConfig({ ...BASE_ENV, MQTT_URL: 'broker.hivemq.com:1883' }), /MQTT_URL/);
});

test('config: ALLOWED_DEVICE_IDS parsed from comma list and validated; limits from env', () => {
  const cfg = loadConfig({ ...BASE_ENV, ALLOWED_DEVICE_IDS: ' em-01, em-sim-01 ,,', RATE_TELEMETRY_PER_S: '0', MAX_NEW_BOOTS_PER_HOUR: '3' });
  assert.deepEqual(cfg.allowedDeviceIds, ['em-01', 'em-sim-01']);
  assert.equal(cfg.rateTelemetryPerS, 0);
  assert.equal(cfg.maxNewBootsPerHour, 3);
  assert.deepEqual(describeConfig(cfg).allowedDeviceIds, ['em-01', 'em-sim-01']);
  assert.throws(() => loadConfig({ ...BASE_ENV, ALLOWED_DEVICE_IDS: 'em-01,Bad_ID' }), /ALLOWED_DEVICE_IDS[\s\S]*Bad_ID/);
  assert.throws(() => loadConfig({ ...BASE_ENV, RATE_EVENTS_PER_MIN: '-1' }), /RATE_EVENTS_PER_MIN/);
});

// ---------- guard ----------
test('guard: allowlist drops unknown device_id for every kind, empty list accepts all', () => {
  const g = createGuard({ allowedDeviceIds: ['em-01'] });
  assert.equal(g.allowlistEnabled, true);
  assert.deepEqual(g.check('telemetry', msg('em-01')), { ok: true });
  for (const kind of ['telemetry', 'event', 'status']) assert.deepEqual(g.check(kind, msg('em-evil')), { ok: false, reason: 'NOT_ALLOWED' });
  assert.equal(g.dropped.NOT_ALLOWED, 3);
  const open = createGuard();
  assert.equal(open.allowlistEnabled, false);
  assert.equal(open.check('telemetry', msg('anything')).ok, true);
});

test('guard: telemetry rate limit, about 2/s sustained after burst, per device_id', () => {
  let t = 0;
  const g = createGuard({ telemetryPerS: 2, telemetryBurst: 4, nowMs: () => t });
  const first = Array.from({ length: 6 }, () => g.check('telemetry', msg('em-01')).ok);
  assert.deepEqual(first, [true, true, true, true, false, false]);
  assert.equal(g.dropped.RATE_LIMITED, 2);
  t = 500; // 0.5 s refills one token
  assert.equal(g.check('telemetry', msg('em-01')).ok, true);
  assert.equal(g.check('telemetry', msg('em-01')).ok, false);
  // 10 s at 10 msg/s: about 20 pass.
  let passed = 0;
  for (let k = 0; k < 100; k++) {
    t += 100;
    if (g.check('telemetry', msg('em-01')).ok) passed += 1;
  }
  assert.ok(passed >= 19 && passed <= 21, `passed ${passed}`);
  assert.equal(g.check('telemetry', msg('em-02')).ok, true, 'other device has its own bucket');
});

test('guard: defaults pass normal cadence and a full device buffer flush', () => {
  let t = 0;
  const g = createGuard({ nowMs: () => t });
  for (let k = 0; k < 60; k++) assert.equal(g.check('telemetry', msg('em-01')).ok, true, 'telemetry buffer flush');
  for (let k = 0; k < 21; k++) assert.equal(g.check('event', msg('em-01')).ok, true, 'event buffer flush plus boot');
  for (let k = 0; k < 1000; k++) {
    t += 2000;
    assert.equal(g.check('telemetry', msg('em-01')).ok, true);
  }
});

test('guard: event rate limit 20/min, separate from telemetry', () => {
  let t = 0;
  const g = createGuard({ eventsPerMin: 20, eventsBurst: 20, nowMs: () => t });
  const count = () => Array.from({ length: 50 }, () => g.check('event', msg('em-01')).ok).filter(Boolean).length;
  assert.equal(count(), 20);
  t = 60000;
  assert.equal(count(), 20);
  assert.equal(g.check('telemetry', msg('em-01')).ok, true);
});

test('guard: new boot_id limit per device per hour; known boot_id still accepted; window slides', () => {
  let t = 0;
  const g = createGuard({ newBootsPerHour: 3, telemetryPerS: 0, nowMs: () => t });
  for (const b of ['b0000001', 'b0000002', 'b0000003']) assert.equal(g.check('telemetry', msg('em-01', b)).ok, true);
  assert.deepEqual(g.check('telemetry', msg('em-01', 'b0000004')), { ok: false, reason: 'BOOT_LIMIT' });
  assert.equal(g.check('event', msg('em-01', 'b0000004')).ok, false);
  assert.equal(g.check('telemetry', msg('em-01', 'b0000002')).ok, true, 'known boot keeps working');
  assert.equal(g.check('telemetry', msg('em-02', 'b0000004')).ok, true, 'other device unaffected');
  t = 3600 * 1000; // first three boots leave the window
  assert.equal(g.check('telemetry', msg('em-01', 'b0000004')).ok, true);
  assert.equal(g.dropped.BOOT_LIMIT, 2);
  const off = createGuard({ newBootsPerHour: 0, telemetryPerS: 0 });
  for (let k = 0; k < 50; k++) assert.equal(off.check('telemetry', msg('em-01', `c${String(k).padStart(7, '0')}`)).ok, true);
});

test('guard in pipeline: limited before dedup, so a dropped message is not marked seen', () => {
  const tel = fixture('valid/telemetry.utility-normal.json');
  let allow = false;
  const guard = { check: () => (allow ? { ok: true } : { ok: false, reason: 'RATE_LIMITED' }) };
  const p = createPipeline({ topicPrefix: PREFIX, dedup: createDedup(), guard, nowMs: () => tel.ts * 1000 });
  const r = p.handle(`${PREFIX}/telemetry`, JSON.stringify(tel));
  assert.equal(r.result, 'limited');
  assert.equal(r.code, 'RATE_LIMITED');
  allow = true;
  assert.equal(p.handle(`${PREFIX}/telemetry`, JSON.stringify(tel)).result, 'accepted');
  allow = false;
  assert.equal(p.handle(`${PREFIX}/telemetry`, '{').code, 'INVALID_JSON', 'contract checks run first');
});

test('log throttle: one line per key per interval with suppressed count', () => {
  let t = 0;
  const th = createLogThrottle({ intervalMs: 1000, nowMs: () => t });
  assert.deepEqual(th.hit('a'), { suppressed: 0 });
  assert.equal(th.hit('a'), null);
  assert.equal(th.hit('a'), null);
  assert.deepEqual(th.hit('b'), { suppressed: 0 });
  t = 1000;
  assert.deepEqual(th.hit('a'), { suppressed: 2 });
});

test('bridge: guard drops are counted in stats and logged with throttling', async () => {
  const tel = fixture('valid/telemetry.utility-normal.json');
  const lines = [];
  const log = createLogger({ level: 'debug', sink: (_lvl, line) => lines.push(line) });
  // Fake MQTT client: start() registers the message handler, we call it directly.
  const handlers = {};
  const fakeClient = {
    connected: true,
    on: (ev, fn) => (handlers[ev] = fn),
    once: () => {},
    subscribe: () => {},
    end: (_f, _o, cb) => cb(),
  };
  const cfg = {
    ...loadConfig({ ...BASE_ENV, ALLOWED_DEVICE_IDS: tel.device_id, RATE_TELEMETRY_BURST: '2', STATS_INTERVAL_MS: '0' }),
    queueFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'emon-guard-')), 'queue.json'),
  };
  const bridge = createBridge(cfg, { log, mqttConnect: () => fakeClient, fetchFn: async () => new Response(JSON.stringify({ ok: true, data: { accepted: { readings: 2, events: 0 }, duplicates: { readings: 0, events: 0 }, rejected: [] }, meta: {} })), nowMs: () => tel.ts * 1000 });
  await bridge.start();
  const send = (body) => handlers.message(`${PREFIX}/telemetry`, Buffer.from(JSON.stringify(body)));
  send({ ...tel, device_id: 'em-evil' });
  send({ ...tel, device_id: 'em-evil', seq: tel.seq + 1 });
  for (let k = 0; k < 5; k++) send({ ...tel, seq: tel.seq + k });
  assert.equal(bridge.stats.limited.NOT_ALLOWED, 2);
  assert.equal(bridge.stats.accepted.telemetry, 2);
  assert.equal(bridge.stats.limited.RATE_LIMITED, 3);
  assert.equal(lines.filter((l) => /dropped by guard/.test(l)).length, 2, 'one line per (code, device)');
  assert.ok(!lines.some((l) => /ALLOWED_DEVICE_IDS is empty/.test(l)));
  await bridge.stop();
});
