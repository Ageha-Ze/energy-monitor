import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAts } from '../src/ats.js';
import { createSocEstimator, energyWhRemaining, runtimeMinEst } from '../src/soc.js';
import { createAlarms } from '../src/alarms.js';
import { ocvFromSoc, socFromOcv } from '../src/battery.js';
import { chargeCurrent } from '../src/device.js';

function feed(ats, ms, v, stepMs = 100) {
  const out = [];
  for (let t = 0; t < ms; t += stepMs) out.push(...ats.update(stepMs, v));
  return out;
}

test('ATS: utility down needs 300 ms below 10.5 V (debounce)', () => {
  const ats = createAts();
  assert.deepEqual(feed(ats, 200, 9.0), []);
  assert.equal(ats.source, 'utility');
  const ev = feed(ats, 100, 9.0);
  assert.deepEqual(ev.map((e) => e.type), ['utility_down', 'ats_transfer']);
  assert.equal(ev[0].source, 'utility');
  assert.equal(ev[1].source, 'battery');
  assert.equal(ev[1].detail, 'utility->battery');
  assert.equal(ats.utilityDown, true);
});

test('ATS: a short dip is ignored (timer resets)', () => {
  const ats = createAts();
  feed(ats, 200, 9.0);
  feed(ats, 100, 12.0);
  assert.deepEqual(feed(ats, 200, 9.0), []);
  assert.equal(ats.source, 'utility');
});

test('ATS: hysteresis, 11.0 V never restores; restore needs > 11.5 V for 5 s', () => {
  const ats = createAts();
  feed(ats, 300, 0);
  assert.deepEqual(feed(ats, 60000, 11.0), []);
  assert.equal(ats.source, 'battery');
  assert.deepEqual(feed(ats, 4900, 12.0), []);
  feed(ats, 100, 11.2); // dip below 11.5 restarts the stable timer
  assert.deepEqual(feed(ats, 4900, 12.0), []);
  const ev = feed(ats, 100, 12.0);
  assert.deepEqual(ev.map((e) => e.type), ['utility_restored', 'ats_transfer']);
  assert.equal(ev[1].source, 'utility');
  assert.equal(ats.utilityDown, false);
});

test('ATS: 11.0 V while utility up does not trigger down (between thresholds)', () => {
  const ats = createAts();
  assert.deepEqual(feed(ats, 10000, 11.0), []);
});

test('SOC: coulomb counting, +1 A for 1 h on 7 Ah adds 14.29 %', () => {
  const s = createSocEstimator({ initialSoc: 50 });
  for (let k = 0; k < 3600; k++) s.update(1, { v: 12.6, i: 1, chargerOn: true });
  assert.ok(Math.abs(s.soc - (50 + 100 / 7)) < 1e-6);
});

test('SOC: clamps to 0..100', () => {
  const s = createSocEstimator({ initialSoc: 1 });
  for (let k = 0; k < 3600; k++) s.update(1, { v: 11, i: -2, chargerOn: false });
  assert.equal(s.soc, 0);
});

test('SOC: full charge rule after 10 min at >= 13.2 V and < 0.35 A', () => {
  const s = createSocEstimator({ initialSoc: 90 });
  for (let k = 0; k < 599; k++) s.update(1, { v: 13.4, i: 0.0, chargerOn: true });
  assert.ok(s.soc < 100);
  s.update(1, { v: 13.4, i: 0.0, chargerOn: true });
  assert.equal(s.soc, 100);
});

test('SOC: full rule does not apply at high current or without charger', () => {
  const a = createSocEstimator({ initialSoc: 80 });
  for (let k = 0; k < 700; k++) a.update(1, { v: 13.4, i: 0.5, chargerOn: true });
  assert.ok(a.soc < 100);
  const b = createSocEstimator({ initialSoc: 80 });
  for (let k = 0; k < 700; k++) b.update(1, { v: 13.4, i: 0, chargerOn: false });
  assert.ok(b.soc < 100);
});

test('SOC: rest correction pulls toward OCV after 10 min at |i| < 0.1 A', () => {
  const s = createSocEstimator({ initialSoc: 90 });
  const v = ocvFromSoc(50);
  for (let k = 0; k < 600; k++) s.update(1, { v, i: 0, chargerOn: false });
  const after10 = s.soc;
  for (let k = 0; k < 3000; k++) s.update(1, { v, i: 0, chargerOn: false });
  assert.ok(after10 < 90);
  assert.ok(Math.abs(s.soc - 50) < 1);
});

test('energy and runtime formulas (DoD 50 %)', () => {
  assert.equal(energyWhRemaining(100), 42);
  assert.ok(Math.abs(energyWhRemaining(60) - 8.4) < 1e-9);
  assert.equal(energyWhRemaining(40), 0);
  assert.equal(runtimeMinEst(42, 12), 210);
  assert.equal(runtimeMinEst(42, 0.4), null);
  assert.equal(runtimeMinEst(84, 0.5), 10080);
});

test('alarms: battery_low by SOC, by voltage only while discharging, with clear hysteresis', () => {
  const a = createAlarms();
  assert.deepEqual(a.update({ soc: 70, v: 11.4, discharging: false }), []);
  assert.deepEqual(a.update({ soc: 70, v: 11.4, discharging: true }).map((e) => e.type), ['battery_low']);
  assert.deepEqual(a.update({ soc: 70, v: 11.55, discharging: true }), []);
  assert.deepEqual(a.update({ soc: 70, v: 11.7, discharging: true }).map((e) => e.type), ['battery_low_cleared']);
  assert.deepEqual(a.update({ soc: 60, v: 12.2, discharging: false }).map((e) => e.type), ['battery_low']);
  assert.deepEqual(a.update({ soc: 60.5, v: 12.2, discharging: false }), []);
  assert.deepEqual(a.update({ soc: 61.5, v: 12.2, discharging: false }).map((e) => e.type), ['battery_low_cleared']);
});

test('alarms: battery_critical below 11.0 V while discharging, clears when charging', () => {
  const a = createAlarms();
  const t1 = a.update({ soc: 5, v: 10.9, discharging: true }).map((e) => e.type);
  assert.deepEqual(t1, ['battery_low', 'battery_critical']);
  assert.deepEqual(a.update({ soc: 5, v: 11.05, discharging: true }), []);
  assert.deepEqual(a.update({ soc: 5, v: 12.0, discharging: false }).map((e) => e.type), ['battery_critical_cleared']);
});

test('OCV table is monotonic and invertible', () => {
  for (let s = 0; s <= 100; s += 5) assert.ok(Math.abs(socFromOcv(ocvFromSoc(s)) - s) < 1e-9);
  assert.equal(socFromOcv(9), 0);
  assert.equal(socFromOcv(14), 100);
});

test('charger current tapers and floats when full', () => {
  assert.equal(chargeCurrent(100), 0.05);
  assert.equal(chargeCurrent(20), 1);
  assert.ok(chargeCurrent(95) < 0.35);
});
