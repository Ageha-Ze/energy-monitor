import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createDedup } from '../src/dedup.js';
import { backoffDelay } from '../src/backoff.js';
import { createQueue } from '../src/queue.js';
import { createBatcher } from '../src/batcher.js';
import { createPipeline } from '../src/pipeline.js';
import { classifyResponse } from '../src/sender.js';
import { createDispatcher } from '../src/dispatcher.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';

const require = createRequire(import.meta.url);
const fixturesDir = path.join(path.dirname(require.resolve('energy-monitor-contract/fixtures/manifest.json')));
const fixture = (name) => JSON.parse(readFileSync(path.join(fixturesDir, name), 'utf8'));
const silent = createLogger({ level: 'silent' });
const PREFIX = 'emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a';
const TOKEN = 'test-token-0123456789abcdef0123456789';
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'emon-bridge-'));

// ---------- dedup ----------
test('dedup: second sighting is a duplicate', () => {
  const d = createDedup();
  assert.equal(d.check('a'), false);
  assert.equal(d.check('a'), true);
  assert.equal(d.check('b'), false);
});

test('dedup: entries expire after TTL', () => {
  let t = 0;
  const d = createDedup({ ttlMs: 1000, now: () => t });
  d.check('a');
  t = 999;
  assert.equal(d.check('a'), true);
  t = 1000;
  assert.equal(d.check('a'), false);
});

test('dedup: LRU capacity evicts oldest keys', () => {
  const d = createDedup({ maxKeys: 3 });
  for (const k of ['a', 'b', 'c', 'd']) d.check(k);
  assert.equal(d.size, 3);
  assert.equal(d.check('a'), false, 'a was evicted');
  assert.equal(d.check('d'), true);
});

// ---------- backoff ----------
test('backoff: exponential, capped, jitter between 50 % and 100 %', () => {
  const opts = { baseMs: 1000, maxMs: 16000 };
  assert.equal(backoffDelay(1, { ...opts, random: () => 1 }), 1000);
  assert.equal(backoffDelay(3, { ...opts, random: () => 1 }), 4000);
  assert.equal(backoffDelay(3, { ...opts, random: () => 0 }), 2000);
  assert.equal(backoffDelay(10, { ...opts, random: () => 1 }), 16000);
  assert.equal(backoffDelay(100, { ...opts, random: () => 1 }), 16000);
  for (let i = 0; i < 100; i++) {
    const d = backoffDelay(2, opts);
    assert.ok(d >= 1000 && d <= 2000);
  }
});

// ---------- queue ----------
test('queue: persists jobs atomically and restores after restart', () => {
  const file = path.join(tmpDir(), 'q', 'queue.json');
  const q1 = createQueue({ file });
  const job = q1.push([{ seq: 1 }, { seq: 2 }], []);
  q1.push([], [{ seq: 0 }]);
  q1.markAttempt(job.id, 'HTTP 500');
  assert.ok(fs.existsSync(file));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['queue.json'], 'no temp files left');

  const q2 = createQueue({ file });
  assert.equal(q2.load(), 2);
  assert.equal(q2.items, 3);
  assert.equal(q2.jobs[0].attempts, 1);
  assert.equal(q2.next().events.length, 1, 'event job goes first');
  q2.remove(q2.next().id);
  assert.equal(createQueue({ file }).load(), 1);
});

test('queue: corrupt file is moved aside, queue starts empty', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'queue.json');
  fs.writeFileSync(file, '{"jobs": [trunc');
  const q = createQueue({ file, log: silent });
  assert.equal(q.load(), 0);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('queue.json.corrupt-')));
});

test('queue: size limit drops oldest readings first, keeps events', () => {
  const q = createQueue({ file: null, maxItems: 5, log: silent });
  q.push([], [{ e: 1 }]);
  q.push([{ r: 1 }, { r: 2 }, { r: 3 }], []);
  q.push([{ r: 4 }, { r: 5 }, { r: 6 }], []);
  assert.equal(q.items, 5);
  const readings = q.jobs.flatMap((j) => j.readings).map((r) => r.r);
  assert.deepEqual(readings, [3, 4, 5, 6]);
  assert.equal(q.jobs.flatMap((j) => j.events).length, 1);
});

test('queue: split halves readings, separates readings and events, refuses single item', () => {
  const q = createQueue({ file: null });
  const a = q.push([1, 2, 3, 4, 5], []);
  assert.equal(q.split(a.id), true);
  assert.deepEqual(q.jobs.map((j) => j.readings), [[1, 2, 3], [4, 5]]);
  const q2 = createQueue({ file: null });
  const b = q2.push([1], [9]);
  q2.split(b.id);
  assert.deepEqual(q2.jobs.map((j) => [j.readings, j.events]), [[[1], []], [[], [9]]]);
  assert.equal(q2.split(q2.jobs[0].id), false);
});

// ---------- batcher ----------
test('batcher: flush emits buffered readings once, empty flush emits nothing', () => {
  const batches = [];
  const b = createBatcher({ onBatch: (x) => batches.push(x) });
  b.add(1);
  b.add(2);
  assert.equal(b.pending, 2);
  assert.equal(b.flush(), 2);
  assert.equal(b.flush(), 0);
  assert.deepEqual(batches, [[1, 2]]);
});

test('batcher: flushes early when max readings reached', () => {
  const batches = [];
  const b = createBatcher({ maxReadings: 3, onBatch: (x) => batches.push(x) });
  for (let i = 0; i < 7; i++) b.add(i);
  assert.deepEqual(batches, [[0, 1, 2], [3, 4, 5]]);
  assert.equal(b.pending, 1);
});

test('batcher: interval timer sends one batch per interval', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const batches = [];
  const b = createBatcher({ onBatch: (x) => batches.push(x) });
  b.start(15000);
  b.add('a');
  t.mock.timers.tick(14999);
  assert.equal(batches.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(batches, [['a']]);
  b.add('b');
  b.add('c');
  t.mock.timers.tick(15000);
  assert.deepEqual(batches, [['a'], ['b', 'c']]);
  t.mock.timers.tick(15000);
  assert.equal(batches.length, 2, 'no empty batch');
  b.stop();
});

// ---------- pipeline ----------
function makePipeline(nowS) {
  return createPipeline({ topicPrefix: PREFIX, dedup: createDedup(), nowMs: () => nowS * 1000 });
}

test('pipeline: valid telemetry and event accepted, duplicate dropped', () => {
  const tel = fixture('valid/telemetry.utility-normal.json');
  const ev = fixture('valid/event.utility-down.json');
  const p = makePipeline(tel.ts + 1);
  assert.equal(p.handle(`${PREFIX}/telemetry`, Buffer.from(JSON.stringify(tel))).result, 'accepted');
  assert.equal(p.handle(`${PREFIX}/telemetry`, Buffer.from(JSON.stringify(tel))).result, 'duplicate');
  // Same seq on the event stream is a different key (separate counters).
  assert.equal(p.handle(`${PREFIX}/event`, Buffer.from(JSON.stringify({ ...ev, seq: tel.seq }))).result, 'accepted');
  // New boot_id with the same seq is not a duplicate.
  assert.equal(p.handle(`${PREFIX}/telemetry`, JSON.stringify({ ...tel, boot_id: '00000001' })).result, 'accepted');
});

test('pipeline: rejects with contract codes in pipeline order', () => {
  const tel = fixture('valid/telemetry.utility-normal.json');
  const p = makePipeline(tel.ts);
  const t = `${PREFIX}/telemetry`;
  const code = (payload) => p.handle(t, payload).code;
  assert.equal(code('x'.repeat(1025)), 'PAYLOAD_TOO_LARGE');
  assert.equal(code('{"schema_version":1,'), 'INVALID_JSON');
  assert.equal(code(JSON.stringify({ ...tel, schema_version: 2 })), 'UNSUPPORTED_SCHEMA_VERSION');
  const { rssi, ...missing } = tel;
  assert.equal(code(JSON.stringify(missing)), 'SCHEMA_INVALID');
  assert.equal(code(JSON.stringify({ ...tel, soc_pct: 101 })), 'SCHEMA_INVALID');
  assert.equal(code(JSON.stringify({ ...tel, ts: tel.ts - 901 })), 'TS_TOO_OLD');
  assert.equal(code(JSON.stringify({ ...tel, ts: tel.ts + 61 })), 'TS_IN_FUTURE');
  assert.equal(p.handle(t, JSON.stringify({ ...tel, ts: tel.ts - 900 })).result, 'accepted');
});

test('pipeline: rejected message is not recorded for dedup', () => {
  const tel = fixture('valid/telemetry.utility-normal.json');
  const p = makePipeline(tel.ts);
  assert.equal(p.handle(`${PREFIX}/telemetry`, JSON.stringify({ ...tel, soc_pct: 200 })).result, 'rejected');
  assert.equal(p.handle(`${PREFIX}/telemetry`, JSON.stringify(tel)).result, 'accepted');
});

test('pipeline: every contract fixture gets the manifest result', () => {
  const manifest = fixture('manifest.json');
  let checked = 0;
  for (const { file, kind, expect } of manifest.cases) {
    if (!['telemetry', 'event', 'status'].includes(kind)) continue;
    const raw = readFileSync(path.join(fixturesDir, file));
    const r = makePipeline(manifest.reference_now).handle(`${PREFIX}/${kind}`, raw);
    if (expect === 'valid') assert.ok(['accepted', 'status'].includes(r.result), `${file}: ${r.code} ${r.message}`);
    else {
      assert.equal(r.result, 'rejected', file);
      assert.equal(r.code, expect, file);
    }
    checked += 1;
  }
  assert.ok(checked >= 20, `checked ${checked} fixtures`);
});

test('pipeline: status validated without ts window, unknown topics ignored', () => {
  const p = makePipeline(1900000000);
  assert.equal(p.handle(`${PREFIX}/status`, JSON.stringify(fixture('valid/status.online.json'))).result, 'status');
  assert.equal(p.handle(`${PREFIX}/status`, '{"state":"online"}').result, 'rejected');
  assert.equal(p.handle(`${PREFIX}/other`, '{}').result, 'ignored');
  assert.equal(p.handle('someone/else/telemetry', '{}').result, 'ignored');
});

// ---------- response classification ----------
test('classifyResponse: maps contract error codes to actions', () => {
  const meta = { schema_version: 1, server_ts: 1, cached: false };
  const err = (code, retryable = false) => JSON.stringify({ ok: false, error: { code, message: 'm', retryable }, meta });
  assert.equal(classifyResponse(200, JSON.stringify({ ok: true, data: {}, meta })).outcome, 'ok');
  assert.equal(classifyResponse(200, err('LOCK_TIMEOUT', true)).outcome, 'retry');
  assert.equal(classifyResponse(200, err('INTERNAL', true)).outcome, 'retry');
  assert.equal(classifyResponse(200, err('UNAUTHORIZED')).outcome, 'unauthorized');
  assert.equal(classifyResponse(200, err('PAYLOAD_TOO_LARGE')).outcome, 'split');
  assert.equal(classifyResponse(200, err('BAD_REQUEST')).outcome, 'drop');
  assert.equal(classifyResponse(200, err('SOMETHING_NEW', true)).outcome, 'retry');
  assert.equal(classifyResponse(200, err('SOMETHING_NEW', false)).outcome, 'drop');
  assert.equal(classifyResponse(500, 'oops').outcome, 'retry');
  assert.equal(classifyResponse(200, '<html>error</html>').outcome, 'retry');
  assert.equal(classifyResponse(200, '{"hello":1}').outcome, 'retry');
});

// ---------- dispatcher (retry) ----------
function flushMicrotasks() {
  return new Promise((r) => setImmediate(r));
}

test('dispatcher: retries with backoff until success, keeps job meanwhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = createQueue({ file: null });
  q.push([{ seq: 1 }], []);
  const outcomes = [{ outcome: 'retry', reason: 'HTTP 500' }, { outcome: 'retry', reason: 'network' }, { outcome: 'ok', data: {} }];
  const calls = [];
  const d = createDispatcher({
    queue: q, token: TOKEN, log: silent, retryBaseMs: 1000, retryMaxMs: 60000, random: () => 1,
    post: async (job) => {
      calls.push(job.id);
      return outcomes.shift();
    },
  });
  d.kick();
  await flushMicrotasks();
  assert.equal(calls.length, 1);
  assert.equal(q.length, 1);
  assert.equal(d.waiting, true);
  t.mock.timers.tick(999);
  await flushMicrotasks();
  assert.equal(calls.length, 1, 'waits first backoff (1000 ms)');
  t.mock.timers.tick(1);
  await flushMicrotasks();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1999);
  await flushMicrotasks();
  assert.equal(calls.length, 2, 'second backoff doubles (2000 ms)');
  t.mock.timers.tick(1);
  await flushMicrotasks();
  assert.equal(calls.length, 3);
  assert.equal(q.length, 0);
  assert.equal(d.failures, 0);
  assert.equal(q.jobs.length, 0);
});

test('dispatcher: while backing off, new jobs wait (global backoff)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = createQueue({ file: null });
  q.push([{ seq: 1 }], []);
  let calls = 0;
  const d = createDispatcher({
    queue: q, token: TOKEN, log: silent, retryBaseMs: 1000, random: () => 1,
    post: async () => (++calls === 1 ? { outcome: 'retry', reason: 'x' } : { outcome: 'ok', data: {} }),
  });
  d.kick();
  await flushMicrotasks();
  q.push([], [{ seq: 0 }]);
  d.kick();
  await flushMicrotasks();
  assert.equal(calls, 1);
  t.mock.timers.tick(1000);
  await flushMicrotasks();
  await flushMicrotasks();
  assert.equal(calls, 3);
  assert.equal(q.length, 0);
});

test('dispatcher: UNAUTHORIZED keeps data and uses long backoff; BAD_REQUEST drops; PAYLOAD_TOO_LARGE splits', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = createQueue({ file: null });
  q.push([1, 2, 3, 4], []);
  const seen = [];
  let mode = 'unauthorized';
  const d = createDispatcher({
    queue: q, token: TOKEN, log: silent, retryUnauthorizedMs: 600000,
    post: async (job) => {
      seen.push(job.readings.length);
      if (mode === 'unauthorized') return { outcome: 'unauthorized', code: 'UNAUTHORIZED' };
      if (job.readings.length > 2) return { outcome: 'split', code: 'PAYLOAD_TOO_LARGE' };
      if (job.readings[0] === 3) return { outcome: 'drop', code: 'BAD_REQUEST' };
      return { outcome: 'ok', data: {} };
    },
  });
  d.kick();
  await flushMicrotasks();
  assert.equal(q.items, 4, 'data kept on UNAUTHORIZED');
  t.mock.timers.tick(599999);
  await flushMicrotasks();
  assert.deepEqual(seen, [4]);
  mode = 'other';
  t.mock.timers.tick(1);
  for (let i = 0; i < 5; i++) await flushMicrotasks();
  assert.deepEqual(seen, [4, 4, 2, 2]);
  assert.equal(q.length, 0, 'first half sent, second half dropped as BAD_REQUEST');
});

test('dispatcher: locally oversized body is split before sending', async () => {
  const q = createQueue({ file: null });
  const big = 'x'.repeat(100);
  q.push(Array.from({ length: 6000 }, (_, i) => ({ i, big })), []);
  const sizes = [];
  const d = createDispatcher({
    queue: q, token: TOKEN, log: silent,
    post: async (job, body) => {
      sizes.push(Buffer.byteLength(body));
      return { outcome: 'ok', data: {} };
    },
  });
  d.kick();
  while (q.length) await flushMicrotasks();
  assert.ok(sizes.length >= 2);
  assert.ok(sizes.every((s) => s <= 512 * 1024));
});

// ---------- config ----------
test('config: requires prefix, URL and token; applies defaults', () => {
  assert.throws(() => loadConfig({}), /TOPIC_PREFIX[\s\S]*APPS_SCRIPT_URL[\s\S]*APPS_SCRIPT_TOKEN/);
  const cfg = loadConfig({ TOPIC_PREFIX: PREFIX, APPS_SCRIPT_URL: 'http://127.0.0.1:8787/exec', APPS_SCRIPT_TOKEN: TOKEN });
  assert.equal(cfg.mqttUrl, 'mqtts://broker.hivemq.com:8883');
  assert.equal(cfg.batchIntervalMs, 15000);
  assert.deepEqual(cfg.allowedDeviceIds, []);
  assert.equal(cfg.rateTelemetryPerS, 2);
  assert.equal(cfg.rateEventsPerMin, 20);
  assert.equal(cfg.maxNewBootsPerHour, 10);
  assert.throws(() => loadConfig({ TOPIC_PREFIX: PREFIX, APPS_SCRIPT_URL: 'http://x/exec', APPS_SCRIPT_TOKEN: TOKEN, MAX_BATCH_READINGS: '501' }), /MAX_BATCH_READINGS/);
});
