// QA Fase 4: T-03 (ATS anti chatter, scenario chatter), S-05 (shared OCV table, critical clear),
// S-09 (example prefix rejected), TLS broker names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAts } from '../src/ats.js';
import { createAlarms } from '../src/alarms.js';
import { ocvFromSoc, socFromOcv, OCV_TABLE } from '../src/battery.js';
import { createEngine } from '../src/engine.js';
import { getScenario } from '../src/scenarios.js';
import { createRng } from '../src/rng.js';
import { BROKERS, resolveBroker, checkTopicPrefix } from '../src/config.js';

function feed(ats, ms, v, stepMs = 100) {
  const out = [];
  for (let t = 0; t < ms; t += stepMs) out.push(...ats.update(stepMs, v));
  return out;
}
const types = (ev) => ev.map((e) => e.type);

// ---------- ATS anti chatter ----------
test('ATS: restore wait doubles 5, 10, 20, 40 s when utility fails within 60 s after transfer back', () => {
  const ats = createAts();
  feed(ats, 300, 0);
  for (const waitS of [5, 10, 20, 40, 80, 160]) {
    assert.equal(ats.restoreWaitMs, waitS * 1000);
    assert.deepEqual(feed(ats, waitS * 1000 - 100, 12.1), [], `no restore before ${waitS} s`);
    assert.deepEqual(types(feed(ats, 100, 12.1)), ['utility_restored', 'ats_transfer']);
    assert.deepEqual(types(feed(ats, 1000, 12.1)), []);
    assert.deepEqual(types(feed(ats, 300, 10.3)), ['utility_down', 'ats_transfer']); // fails 1.3 s later
  }
  assert.equal(ats.restoreWaitMs, 300000, 'capped at 300 s');
  feed(ats, 300000, 12.1);
  feed(ats, 300, 10.3);
  assert.equal(ats.restoreWaitMs, 300000, 'stays at the cap');
});

test('ATS: failure more than 60 s after transfer back does not grow the wait', () => {
  const ats = createAts();
  feed(ats, 300, 0);
  feed(ats, 5000, 12.1);
  assert.equal(ats.source, 'utility');
  feed(ats, 61000, 12.1);
  assert.deepEqual(types(feed(ats, 300, 0)), ['utility_down', 'ats_transfer']);
  assert.equal(ats.restoreWaitMs, 5000);
});

test('ATS: wait resets to 5 s after utility stable for 10 minutes', () => {
  const ats = createAts();
  feed(ats, 300, 0);
  feed(ats, 5000, 12.1);
  feed(ats, 300, 0); // chatter: wait 10 s
  feed(ats, 10000, 12.1);
  feed(ats, 300, 0); // wait 20 s
  assert.equal(ats.restoreWaitMs, 20000);
  feed(ats, 20000, 12.1);
  assert.equal(ats.source, 'utility');
  feed(ats, 599000, 12.1);
  assert.equal(ats.restoreWaitMs, 20000, 'not yet 10 minutes');
  feed(ats, 1000, 12.1);
  assert.equal(ats.restoreWaitMs, 5000);
  feed(ats, 300, 0);
  assert.equal(ats.restoreWaitMs, 5000, 'outage long after reset uses the base wait');
  const ev = feed(ats, 5000, 12.1);
  assert.deepEqual(types(ev), ['utility_restored', 'ats_transfer']);
  assert.match(ev[0].detail, /stabil 5 s/);
});

test('scenario chatter: transfers in 1 simulated hour are bounded (was 1359 without backoff)', () => {
  const engine = createEngine({ deviceId: 'em-sim-01', bootId: 'abcd1234', scenario: getScenario('chatter'), random: createRng(3) });
  let now = 1794700000000;
  const events = [...engine.boot(now)];
  let weakFromS = null;
  let weakEvents = null;
  for (let k = 0; k < 5000; k++) {
    now += 2000;
    const r = engine.tick(now);
    if (r.notes.some((n) => n.includes('adaptor lemah'))) weakFromS = engine.physicalTimeS;
    events.push(...r.messages.filter((m) => m.kind === 'event'));
    if (r.notes.some((n) => n.includes('adaptor normal kembali'))) weakEvents = events.filter((m) => m.kind === 'event').slice();
    if (r.done) break;
  }
  assert.ok(weakFromS !== null && weakEvents, 'scenario reached the weak and recovery phases');
  const transfers = weakEvents.filter((m) => m.body.type === 'ats_transfer').length;
  // 5+10+20+40+80+160 s then 300 s per cycle: about 17 cycles = 34 transfers per hour.
  assert.ok(transfers >= 20 && transfers <= 50, `transfers in 1 h: ${transfers}`);
  const last = events.filter((m) => m.body.type === 'utility_restored').at(-1).body;
  assert.match(last.detail, /stabil 300 s/);
  assert.equal(engine.device.view().source, 'utility', 'back on utility after the adaptor recovers');
});

// ---------- OCV table and alarms ----------
test('OCV: table points match docs/assumptions.md exactly, interpolation between points', () => {
  const expected = {
    100: 12.73, 90: 12.62, 80: 12.5, 70: 12.37, 60: 12.24, 50: 12.1, 40: 11.96, 30: 11.81, 20: 11.66, 10: 11.51, 0: 11.31,
  };
  assert.equal(OCV_TABLE.length, 11);
  for (const [soc, v] of Object.entries(expected)) {
    assert.ok(Math.abs(ocvFromSoc(Number(soc)) - v) < 1e-9, `${soc} % -> ${v} V`);
    assert.ok(Math.abs(socFromOcv(v) - Number(soc)) < 1e-9, `${v} V -> ${soc} %`);
  }
  assert.ok(Math.abs(ocvFromSoc(55) - 12.17) < 1e-9);
  assert.ok(Math.abs(socFromOcv(12.0) - (40 + (10 * 0.04) / 0.14)) < 1e-9); // about 42.9 %
  assert.equal(socFromOcv(11.3), 0);
  assert.equal(socFromOcv(12.8), 100);
});

test('alarms: battery_critical clears only when V > 11.1 V, regardless of discharging', () => {
  const a = createAlarms();
  assert.ok(types(a.update({ soc: 5, v: 10.9, discharging: true })).includes('battery_critical'));
  assert.deepEqual(types(a.update({ soc: 5, v: 11.05, discharging: false })), [], 'not discharging is not enough');
  assert.deepEqual(types(a.update({ soc: 5, v: 11.1, discharging: false })), [], '11.1 V exactly does not clear');
  assert.deepEqual(types(a.update({ soc: 5, v: 11.11, discharging: true })), ['battery_critical_cleared']);
  assert.equal(a.critical, false);
});

// ---------- config ----------
test('config: broker names, hivemq is TLS 8883, hivemq-tcp is 1883', () => {
  assert.equal(resolveBroker('hivemq'), 'mqtts://broker.hivemq.com:8883');
  assert.equal(resolveBroker('hivemq-tcp'), 'mqtt://broker.hivemq.com:1883');
  assert.equal(resolveBroker('local'), BROKERS.local);
  assert.equal(resolveBroker('mqtts://example.org:8883'), 'mqtts://example.org:8883');
  assert.throws(() => resolveBroker('broker.hivemq.com'), /tidak dikenal/);
  assert.throws(() => resolveBroker('https://broker.hivemq.com'), /tidak dikenal/);
});

test('config: old example prefix and the .env.example placeholder are rejected with a clear message', () => {
  assert.match(checkTopicPrefix('emon/ganti0dengan0hex0acak0minimal024'), /masih nilai contoh/);
  assert.match(checkTopicPrefix('emon/GANTI_DENGAN_HEX_ACAK'), /tidak valid/);
  assert.match(checkTopicPrefix(undefined), /tidak ada atau tidak valid/);
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8').match(/^TOPIC_PREFIX=(.*)$/m)[1];
  assert.notEqual(checkTopicPrefix(example), null);
  assert.equal(checkTopicPrefix('emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a'), null);
});
