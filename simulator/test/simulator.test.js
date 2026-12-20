import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeGatewayPayload, isFrozen, deriveEvents, DEFAULT_TOPIC } from 'energy-monitor-contract/core';
import { generateMessages } from '../src/generator.js';
import { assertSafeTopic, resolveBroker, DEFAULT_SIM_TOPIC, REAL_TOPIC } from '../src/config.js';
import { createRng } from '../src/rng.js';
import { createPanel, advance } from '../src/panel.js';
import { runStream, postSink } from '../src/runner.js';

const START = Date.parse('2026-12-20T03:00:00Z') / 1000;
const gen = (scenario, extra = {}) => [...generateMessages({ scenario, seed: 7, startTs: START, ...extra })];
const toReadings = (msgs) => msgs.filter((m) => m.payload).map((m) => normalizeGatewayPayload(m.payload, { checkTs: false }).reading);
const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

for (const name of ['normal', 'heatup', 'mcb_trip', 'freeze', 'duplicates', 'jitter']) {
  test(`skenario ${name}: semua payload valid menurut kontrak`, () => {
    const msgs = gen(name);
    assert.ok(msgs.length > 20);
    for (const m of msgs) {
      assert.equal(m.kind === 'invalid', false);
      const r = normalizeGatewayPayload(JSON.parse(m.text), { checkTs: false });
      assert.ok(r.ok, JSON.stringify(r));
      assert.ok([0, 1].includes(JSON.parse(m.text).mcbClosedStatus));
    }
  });
}

test('seed sama menghasilkan keluaran sama, seed beda berbeda', () => {
  const a = gen('demo', { durationS: 2000 }).map((m) => m.text);
  const b = gen('demo', { durationS: 2000 }).map((m) => m.text);
  const c = [...generateMessages({ scenario: 'demo', seed: 99, startTs: START, durationS: 2000 })].map((m) => m.text);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('histeresis relay (langkah 1 detik): ON di >= 36, OFF di <= 35, tahan di antaranya, tidak peduli MCB', () => {
  const rng = createRng(5);
  const panel = createPanel(rng);
  panel.teq = [40, 40, 40];
  let sawOn = false, sawOff = false, prev = [0, 0, 0];
  for (let sec = 0; sec < 1500; sec++) {
    if (sec === 400) panel.mcb = 0;
    if (sec === 800) { panel.mcb = 1; panel.teq = [31, 31, 31]; }
    advance(panel, 1);
    for (let n = 0; n < 3; n++) {
      const t = Math.round(panel.temps[n] * 10) / 10;
      if (prev[n] === 0 && panel.relay[n] === 1) { assert.ok(t >= 36); sawOn = true; }
      if (prev[n] === 1 && panel.relay[n] === 0) { assert.ok(t <= 35); sawOff = true; }
      if (t > 35 && t < 36) assert.equal(panel.relay[n], prev[n]);
      if (t >= 36) assert.equal(panel.relay[n], 1);
      if (t <= 35) assert.equal(panel.relay[n], 0);
    }
    prev = [...panel.relay];
  }
  assert.ok(sawOn && sawOff);
});

test('heatup: ruang melewati 36, relay ON, lalu turun di bawah 35, relay OFF', () => {
  const rs = toReadings(gen('heatup'));
  for (let n = 1; n <= 3; n++) {
    const iOn = rs.findIndex((r) => r[`k${n}`] === 1);
    assert.ok(iOn > 0, `relay ${n} menyala`);
    const iOff = rs.findIndex((r, j) => j > iOn && r[`k${n}`] === 0);
    assert.ok(iOff > iOn, `relay ${n} mati lagi`);
    assert.ok(rs.slice(iOff).some((r) => r[`t${n}`] < 35));
  }
});

test('suhu turun saat kipas efektif menyala, naik saat mati', () => {
  const rs = toReadings(gen('heatup'));
  let rise = 0, fall = 0;
  for (let j = 1; j < rs.length; j++) {
    if (rs[j - 1].fan1 === 1 && rs[j].fan1 === 1) fall += rs[j].t1 - rs[j - 1].t1;
    if (rs[j - 1].fan1 === 0 && rs[j].fan1 === 0 && rs[j].t1 > 33) rise += rs[j].t1 - rs[j - 1].t1;
  }
  assert.ok(fall < 0 && rise > 0);
});

test('mcb_trip: relay tetap 1, kipas efektif 0, suhu naik, lalu pulih dan turun', () => {
  const rs = toReadings(gen('mcb_trip'));
  const trip = rs.filter((r) => r.mcb === 0);
  assert.ok(trip.length > 10);
  assert.ok(trip.every((r) => r.fan1 === 0 && r.fan2 === 0 && r.fan3 === 0));
  assert.ok(trip.some((r) => r.k1 === 1 || r.k2 === 1 || r.k3 === 1), 'relay tetap diperintah ON saat trip');
  assert.ok(trip.at(-1).t1 > trip[0].t1 + 0.5, 'suhu terus naik saat trip');
  const iRestore = rs.findIndex((r, j) => j > 0 && rs[j - 1].mcb === 0 && r.mcb === 1);
  assert.ok(iRestore > 0, 'MCB pulih');
  const after = rs.slice(iRestore);
  assert.ok(after.some((r) => r.fan1 === 1));
  assert.ok(after.at(-1).t1 < after[0].t1, 'suhu turun setelah pulih');
  const types = [];
  let st = null;
  rs.forEach((r, j) => { const d = deriveEvents(j ? rs[j - 1] : null, r, st); st = d.state; types.push(...d.events.map((e) => e.type)); });
  for (const t of ['mcb_trip', 'fan_blocked', 'mcb_restored', 'fan_blocked_cleared', 'room_hot']) assert.ok(types.includes(t), t);
});

test('freeze: nilai beku 3 menit terdeteksi isFrozen, jendela normal tidak', () => {
  const msgs = gen('freeze');
  const frozen = toReadings(msgs.filter((m) => m.kind === 'frozen'));
  assert.ok(frozen.length >= 30);
  assert.ok(frozen.at(-1).ts - frozen[0].ts >= 170);
  assert.equal(isFrozen(frozen), true);
  assert.equal(new Set(frozen.map((r) => r.ts)).size, frozen.length, 'timestamp tetap baru');
  const normal = toReadings(msgs.filter((m) => m.kind === 'normal')).slice(0, 20);
  assert.equal(isFrozen(normal), false);
});

test('duplicates: pesan dobel punya timestamp dan isi sama, jeda 0.1 detik', () => {
  const msgs = gen('duplicates');
  const dups = msgs.filter((m) => m.kind === 'duplicate');
  assert.ok(dups.length > 10 && dups.length < msgs.length / 2);
  msgs.forEach((m, j) => {
    if (m.kind !== 'duplicate') return;
    assert.equal(m.text, msgs[j - 1].text);
    assert.ok(Math.abs(m.delayS - 0.1) < 1e-9);
  });
});

test('jitter: interval 2 sampai 8 detik dengan jeda 25 detik', () => {
  const rs = toReadings(gen('jitter', { durationS: 3000 }));
  const gaps = rs.slice(1).map((r, j) => r.ts - rs[j].ts);
  assert.ok(gaps.every((g) => (g >= 2 && g <= 8) || g === 25));
  assert.ok(gaps.includes(25));
  assert.ok(new Set(gaps).size >= 5);
});

test('invalid: sebagian payload ditolak kontrak, sisanya valid', () => {
  const msgs = gen('invalid');
  const bad = msgs.filter((m) => m.kind === 'invalid');
  assert.ok(bad.length >= 5);
  for (const m of bad) {
    let ok = true;
    try { ok = normalizeGatewayPayload(JSON.parse(m.text), { checkTs: false }).ok; } catch { ok = false; }
    assert.equal(ok, false, m.note);
  }
  for (const m of msgs.filter((x) => x.kind !== 'invalid')) assert.ok(normalizeGatewayPayload(JSON.parse(m.text), { checkTs: false }).ok);
});

test('energi terakumulasi naik, daya naik dengan kipas efektif, humidity berlawanan suhu', () => {
  const rs = toReadings(gen('heatup', { durationS: 6000, loop: true }));
  for (let j = 1; j < rs.length; j++) assert.ok(rs[j].e_wh >= rs[j - 1].e_wh);
  assert.ok(rs.at(-1).e_wh > rs[0].e_wh);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const on3 = rs.filter((r) => r.fan1 + r.fan2 + r.fan3 >= 1);
  const off = rs.filter((r) => r.fan1 + r.fan2 + r.fan3 === 0);
  assert.ok(on3.length && off.length);
  assert.ok(mean(on3.map((r) => r.p)) > mean(off.map((r) => r.p)) + 3);
  assert.ok(rs.every((r) => r.pzem_alarm === 0));
  const rt = toReadings(gen('mcb_trip'));
  const hot = rt.filter((r) => r.t1 > 36.5), cool = rt.filter((r) => r.t1 < 33);
  assert.ok(hot.length && cool.length);
  assert.ok(mean(hot.map((r) => r.h1)) < mean(cool.map((r) => r.h1)));
  assert.ok(rt.every((r, j) => !j || r.e_wh >= rt[j - 1].e_wh));
});

test('demo menjalankan semua jenis pesan dan berulang', () => {
  const msgs = [...generateMessages({ scenario: 'demo', seed: 3, startTs: START, durationS: 8000, loop: true })];
  const kinds = new Set(msgs.map((m) => m.kind));
  for (const k of ['normal', 'duplicate', 'frozen', 'invalid']) assert.ok(kinds.has(k), k);
  const trips = toReadings(msgs).filter((r, j, a) => j && a[j - 1].mcb === 1 && r.mcb === 0);
  assert.ok(trips.length >= 2, 'demo berulang');
});

test('larangan topik asli di broker publik, boleh topik uji', () => {
  const emqx = resolveBroker('emqx');
  assert.equal(REAL_TOPIC, DEFAULT_TOPIC);
  assert.throws(() => assertSafeTopic(emqx, DEFAULT_TOPIC), /DITOLAK/);
  assert.throws(() => assertSafeTopic(emqx, `/${DEFAULT_TOPIC.toUpperCase()}/`), /DITOLAK/);
  assert.throws(() => assertSafeTopic('wss://broker.emqx.io:8084/mqtt', DEFAULT_TOPIC), /DITOLAK/);
  assert.throws(() => assertSafeTopic(emqx, 'datacenter/#'), /wildcard/);
  assert.equal(assertSafeTopic(emqx, DEFAULT_SIM_TOPIC), DEFAULT_SIM_TOPIC);
  assert.notEqual(DEFAULT_SIM_TOPIC, DEFAULT_TOPIC);
});

test('CLI menolak topik asli ke broker.emqx.io sebelum konek', () => {
  const r = spawnSync(process.execPath, [CLI, '--broker', 'emqx', '--topic', DEFAULT_TOPIC], { encoding: 'utf8', timeout: 15000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /DITOLAK/);
});

test('runStream dengan time-factor max dan postSink batch', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return { status: 200, text: async () => JSON.stringify({ ok: true, data: {}, meta: {} }) };
  };
  const sink = postSink('http://x/exec', { batchSize: 10, fetchImpl });
  const seen = [];
  const stats = await runStream(generateMessages({ scenario: 'normal', seed: 1, startTs: START, durationS: 100 }), [sink], {
    timeFactor: Infinity, onMessage: (m) => seen.push(m),
  });
  assert.equal(stats.sent, 20);
  assert.deepEqual(calls.map((c) => c.length), [10, 10]);
});
