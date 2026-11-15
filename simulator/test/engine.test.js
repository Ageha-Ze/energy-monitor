import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createValidator, dedupKey } from 'energy-monitor-contract';
import { createEngine } from '../src/engine.js';
import { SCENARIOS, getScenario, createScenarioRunner, CORRUPTIONS } from '../src/scenarios.js';
import { createRng } from '../src/rng.js';
import { createOutbox } from '../src/outbox.js';

const { validate, validateRaw } = createValidator();
const START = 1794700000000;

function run(name, { maxTicks = 20000, intervalMs = 2000 } = {}) {
  const engine = createEngine({
    deviceId: 'em-sim-01',
    bootId: 'abcd1234',
    intervalMs,
    scenario: getScenario(name),
    random: createRng(42),
  });
  let now = START;
  const messages = engine.boot(now).map((m) => ({ ...m, nowMs: now }));
  const wifi = [];
  for (let k = 0; k < maxTicks; k++) {
    now += intervalMs;
    const r = engine.tick(now);
    messages.push(...r.messages.map((m) => ({ ...m, nowMs: now })));
    if (r.wifi) wifi.push(r.wifi);
    if (r.done) return { messages, wifi, engine, ticks: k + 1 };
  }
  throw new Error(`${name} did not finish`);
}

const valid = (msgs, kind) => msgs.filter((m) => m.kind === kind && !m.raw).map((m) => m.body);

for (const name of [...Object.keys(SCENARIOS), 'demo']) {
  test(`scenario ${name}: every non-corrupt payload is valid per contract`, () => {
    const { messages } = run(name);
    for (const m of messages.filter((x) => !x.raw)) {
      const r = validate(m.kind, m.body, { nowS: m.body.ts });
      assert.ok(r.ok, `${m.kind} seq ${m.body.seq}: ${r.message}`);
      assert.ok(JSON.stringify(m.body).length <= 1024);
    }
    valid(messages, 'telemetry').forEach((t, i) => assert.equal(t.seq, i, 'telemetry seq contiguous from 0'));
    valid(messages, 'event').forEach((e, i) => assert.equal(e.seq, i, 'event seq contiguous from 0'));
    assert.equal(valid(messages, 'event')[0].type, 'boot');
  });
}

test('outage: utility_down, ats_transfer, utility_restored, ats_transfer in order', () => {
  const { messages } = run('outage');
  const events = valid(messages, 'event');
  assert.deepEqual(events.map((e) => e.type), ['boot', 'utility_down', 'ats_transfer', 'utility_restored', 'ats_transfer']);
  assert.equal(events[2].snapshot.active_source, 'battery');
  assert.equal(events[4].snapshot.active_source, 'utility');
  const tel = valid(messages, 'telemetry');
  const onBattery = tel.filter((t) => t.active_source === 'battery');
  assert.ok(onBattery.length >= 18, `on battery ${onBattery.length}`);
  for (const t of onBattery) {
    assert.ok(t.battery.i < 0, 'discharging while on battery');
    assert.equal(t.alarms.utility_down, true);
  }
  for (const t of tel) {
    const expected = t.active_source === 'utility' ? Math.max(0, t.utility.p) : Math.max(0, -t.battery.p);
    assert.equal(t.load_p, expected);
  }
});

test('drain: battery_low then battery_critical, SOC falls, energy reaches 0, recharges', () => {
  const { messages } = run('drain');
  const types = valid(messages, 'event').map((e) => e.type);
  const iLow = types.indexOf('battery_low');
  const iCrit = types.indexOf('battery_critical');
  assert.ok(iLow > 0 && iCrit > iLow, types.join(','));
  assert.ok(types.includes('battery_critical_cleared'));
  assert.ok(types.includes('battery_low_cleared'));
  const tel = valid(messages, 'telemetry');
  const minSoc = Math.min(...tel.map((t) => t.soc_pct));
  assert.ok(minSoc < 15, `min soc ${minSoc}`);
  assert.ok(tel.some((t) => t.energy_wh_remaining === 0 && t.runtime_min_est === 0));
  assert.ok(tel.at(-1).soc_pct >= 80);
  assert.ok(tel.at(-1).battery.i > 0, 'charging at the end');
});

test('load: load_level follows measured power (1 below 18 W, 2 above)', () => {
  const tel = valid(run('load').messages, 'telemetry');
  const levels = new Set(tel.map((t) => `${t.active_source}:${t.load_level}`));
  for (const k of ['utility:1', 'utility:2', 'battery:1', 'battery:2']) assert.ok(levels.has(k), k);
  for (const t of tel) assert.equal(t.load_level, t.load_p < 18 ? 1 : 2);
});

test('wifi: engine signals down then up', () => {
  assert.deepEqual(run('wifi').wifi, ['down', 'up']);
});

test('corrupt: each payload fails with the expected bridge code', () => {
  const { messages } = run('corrupt');
  const bad = messages.filter((m) => m.raw);
  assert.deepEqual(bad.map((m) => m.corrupt).sort(), [...CORRUPTIONS].sort());
  const seen = new Set(valid(messages, 'telemetry').map((t) => dedupKey('telemetry', t)));
  for (const m of bad) {
    const r = validateRaw(m.kind, m.raw, { nowS: Math.floor(m.nowMs / 1000) });
    if (m.expect === 'DUPLICATE') {
      assert.ok(r.ok);
      assert.ok(seen.has(dedupKey('telemetry', r.value)));
    } else {
      assert.equal(r.ok, false, m.corrupt);
      assert.equal(r.code, m.expect, m.corrupt);
    }
  }
});

test('runtime_min_est is null only when load_p < 0.5 W', () => {
  const tel = valid(run('outage').messages, 'telemetry');
  for (const t of tel) assert.equal(t.runtime_min_est === null, t.load_p < 0.5);
});

test('scenario runner: until waits for condition, loop restarts', () => {
  const def = { steps: [{ after: 0, note: 'a' }, { after: 5, until: (s) => s.ok, note: 'b' }, { after: 1, end: true }] };
  const r = createScenarioRunner(def, { loop: true });
  assert.deepEqual(r.advance(0, {}).actions.map((a) => a.note), ['a']);
  assert.deepEqual(r.advance(10, { ok: false }).actions, []);
  assert.deepEqual(r.advance(11, { ok: true }).actions.map((a) => a.note), ['b']);
  const end = r.advance(12, {});
  assert.equal(end.actions[0].end, true);
  assert.equal(end.done, false);
  assert.deepEqual(r.advance(12, {}).actions.map((a) => a.note), ['a']);
});

test('outbox: ring buffer drops oldest, events first, stale entries skipped', () => {
  const o = createOutbox({ maxTelemetry: 3, maxEvents: 2, maxAgeS: 900 });
  for (let i = 0; i < 5; i++) o.push({ kind: 'telemetry', ts: 1000 + i, id: `t${i}` });
  o.push({ kind: 'event', ts: 1001, id: 'e0' });
  assert.equal(o.size, 4);
  assert.equal(o.dropped, 2);
  assert.deepEqual(o.drain(1004).map((m) => m.id), ['e0', 't2', 't3', 't4']);
  o.push({ kind: 'telemetry', ts: 100, id: 'old' });
  o.push({ kind: 'telemetry', ts: 1500, id: 'new' });
  assert.deepEqual(o.drain(1500).map((m) => m.id), ['new']);
});
