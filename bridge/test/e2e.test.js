import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';
import { normalizeGatewayRaw, DEFAULT_TOPIC } from 'energy-monitor-contract/core';
import { startLocalBroker } from '../scripts/local-broker.js';
import { createMockServer, DEV_TOKEN } from '../mock-appsscript.js';

const CLI = fileURLToPath(new URL('../../simulator/src/cli.js', import.meta.url));
const TOPIC = 'datacenter-sim/panel/smart_edge_module/telemetry';

function runCli(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

test('e2e: simulator -> broker lokal -> subscriber, dan --post -> mock Apps Script', async () => {
  const broker = await startLocalBroker({ tcpPort: 0, wsPort: 0 });
  const mock = createMockServer();
  const mockPort = await mock.listen(0);
  const sub = await mqtt.connectAsync(`mqtt://127.0.0.1:${broker.tcpPort}`);
  const received = [];
  sub.on('message', (topic, buf) => received.push({ topic, text: buf.toString() }));
  await sub.subscribeAsync(`datacenter-sim/#`);
  const wsSub = await mqtt.connectAsync(`ws://127.0.0.1:${broker.wsPort}/mqtt`);
  const wsGot = [];
  wsSub.on('message', (_t, b) => wsGot.push(b.toString()));
  await wsSub.subscribeAsync(TOPIC);

  try {
    const r = await runCli([
      '--scenario', 'duplicates', '--broker', `mqtt://127.0.0.1:${broker.tcpPort}`,
      '--post', `http://127.0.0.1:${mockPort}/exec`, '--post-token', DEV_TOKEN, '--post-batch', '10',
      '--time-factor', 'max', '--duration', '300', '--seed', '4',
    ]);
    assert.equal(r.code, 0, r.err + r.out);
    await new Promise((res) => setTimeout(res, 300));

    assert.ok(received.length >= 60, `diterima ${received.length}`);
    assert.ok(received.every((m) => m.topic === TOPIC));
    assert.notEqual(TOPIC, DEFAULT_TOPIC);
    for (const m of received) assert.ok(normalizeGatewayRaw(m.text, { checkTs: false }).ok);
    assert.equal(wsGot.length, received.length, 'subscriber WebSocket juga menerima');

    const unique = new Set(received.map((m) => JSON.parse(m.text).timestamp));
    assert.ok(unique.size < received.length, 'ada pesan dobel');
    assert.equal(mock.store.readings.length, unique.size, 'mock dedup per timestamp');

    const api = await (await fetch(`http://127.0.0.1:${mockPort}/exec?action=latest&token=${DEV_TOKEN}`)).json();
    assert.equal(api.ok, true);
    assert.equal(api.data.reading.ts_wib, JSON.parse(received.at(-1).text).timestamp);
  } finally {
    await sub.endAsync(true);
    await wsSub.endAsync(true);
    await mock.close();
    await broker.close();
  }
});

test('e2e: simulator menolak topik asli di broker publik tanpa menyambung', async () => {
  const r = await runCli(['--broker', 'emqx', '--topic', DEFAULT_TOPIC, '--duration', '10']);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /DITOLAK/);
});

test('e2e: --post token salah dilaporkan, simulator tetap selesai', async () => {
  const mock = createMockServer();
  const port = await mock.listen(0);
  try {
    const r = await runCli(['--no-mqtt', '--post', `http://127.0.0.1:${port}/exec`, '--post-token', 'salah', '--time-factor', 'max', '--duration', '30']);
    assert.equal(r.code, 0);
    assert.match(r.out + r.err, /UNAUTHORIZED/);
    assert.equal(mock.store.readings.length, 0);
  } finally {
    await mock.close();
  }
});
