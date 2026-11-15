// End-to-end: aedes broker + simulator + bridge + mock Apps Script, all in this process.
// The simulator is loaded from ../simulator/src (runner has no package imports; mqtt.connect is injected).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mqtt from 'mqtt';
import { startLocalBroker } from '../scripts/local-broker.js';
import { createMockAppsScript, DEV_TOKEN } from '../mock-appsscript.js';
import { createBridge } from '../src/bridge.js';
import { createLogger } from '../src/logger.js';
import { createSimulator } from '../../simulator/src/runner.js';
import { CORRUPTIONS } from '../../simulator/src/scenarios.js';

const PREFIX = 'emon/e2e0000000000000000000000000001';

async function waitFor(cond, timeoutMs, onPoll = () => {}) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (cond()) return true;
    onPoll();
    await new Promise((r) => setTimeout(r, 100));
  }
  return cond();
}

test('e2e: utility outage and recovery reach the mock, corrupt payloads are rejected', { timeout: 60000 }, async () => {
  const lines = [];
  const log = createLogger({ level: 'debug', sink: (_lvl, line) => lines.push(line) });
  const broker = await startLocalBroker({ tcpPort: 0, wsPort: null, host: '127.0.0.1' });
  const mock = createMockAppsScript({});
  const mockPort = await mock.listen(0);
  mock.failNext(2, 'lock'); // first two POSTs fail: exercises retry with backoff

  const queueFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'emon-e2e-')), 'queue.json');
  const bridge = createBridge(
    {
      mqttUrl: `mqtt://127.0.0.1:${broker.tcpPort}`,
      mqttClientId: 'e2e-bridge',
      mqttCleanSession: true,
      mqttKeepaliveS: 30,
      topicPrefix: PREFIX,
      appsScriptUrl: `http://127.0.0.1:${mockPort}/exec`,
      appsScriptToken: DEV_TOKEN,
      batchIntervalMs: 500,
      maxBatchReadings: 500,
      queueFile,
      queueMaxItems: 50000,
      retryBaseMs: 100,
      retryMaxMs: 1000,
      retryUnauthorizedMs: 1000,
      httpTimeoutMs: 5000,
      dedupTtlMs: 1800000,
      dedupMaxKeys: 20000,
      statsIntervalMs: 0,
    },
    { log },
  );

  try {
    await bridge.start();

    const scenario = {
      timeFactor: 10, // 100 ms ticks x 10 = 1 s of physics per telemetry
      steps: [
        { after: 0, utility: true, load: 1 },
        { after: 3, utility: false },
        { after: 2, wifi: 'down' },
        { after: 4, wifi: 'up' },
        { after: 6, utility: true },
        { after: 8, corrupt: CORRUPTIONS },
        { after: 3, end: true },
      ],
    };
    const sim = createSimulator({
      connect: mqtt.connect,
      url: `mqtt://127.0.0.1:${broker.tcpPort}`,
      topicPrefix: PREFIX,
      deviceId: 'em-sim-01',
      intervalMs: 100,
      scenario,
      seed: 7,
    }).start();
    const simStats = await sim.done;

    const expectedEvents = ['boot', 'utility_down', 'ats_transfer', 'utility_restored', 'ats_transfer'];
    assert.deepEqual(simStats.events, expectedEvents);
    assert.ok(simStats.buffered > 0, 'some data was buffered while WiFi was down');

    const arrived = await waitFor(
      () => mock.store.readings.length >= simStats.telemetry && mock.store.events.length >= expectedEvents.length && bridge.idle,
      20000,
      () => bridge.flushNow(),
    );
    assert.ok(arrived, `readings ${mock.store.readings.length}/${simStats.telemetry}, events ${mock.store.events.length}\n${lines.slice(-30).join('\n')}`);

    // All valid telemetry arrived exactly once, seq contiguous.
    const seqs = mock.store.readings.map((r) => r.reading.seq).sort((a, b) => a - b);
    assert.deepEqual(seqs, Array.from({ length: simStats.telemetry }, (_, i) => i));

    // Events in seq order with correct sources.
    const events = mock.store.events.map((e) => e.event).sort((a, b) => a.seq - b.seq);
    assert.deepEqual(events.map((e) => e.type), expectedEvents);
    assert.equal(events[2].snapshot.active_source, 'battery');
    assert.equal(events[4].snapshot.active_source, 'utility');
    assert.equal(mock.store.events.find((e) => e.event.type === 'utility_down').severity, 'warning');

    // Telemetry shows the outage and the recovery.
    const readings = mock.store.readings.map((r) => r.reading).sort((a, b) => a.seq - b.seq);
    assert.ok(readings.some((r) => r.active_source === 'battery' && r.alarms.utility_down && r.battery.i < 0));
    assert.equal(readings.at(-1).active_source, 'utility');

    // Corrupt payloads were rejected by the bridge with the expected codes and never stored.
    const expectedCodes = {};
    for (const c of simStats.corrupt) if (c.expect !== 'DUPLICATE') expectedCodes[c.expect] = (expectedCodes[c.expect] ?? 0) + 1;
    assert.deepEqual(bridge.stats.rejected, expectedCodes);
    assert.equal(bridge.stats.duplicate.telemetry, 1);
    assert.ok(!readings.some((r) => r.soc_pct > 100 || r.ts > 1e10));

    // Retry happened and LWT / online status were observed.
    assert.equal(mock.counters.failures, 2);
    assert.ok(bridge.stats.send_failed >= 2);
    assert.ok(bridge.stats.status.offline >= 1, 'LWT offline seen');
    const statusLines = lines.filter((l) => /device|status/.test(l)).join(' | ');
    assert.ok(bridge.stats.status.online >= 2, `online at boot and after reconnect ${JSON.stringify(bridge.stats.status)} ${statusLines}`);

    // Range API returns the data for the dashboard.
    // to is exclusive, so ask a little past now to include the current second.
    const to = Math.floor(Date.now() / 1000) + 60;
    const range = await (await fetch(`http://127.0.0.1:${mockPort}/exec?action=range&token=${DEV_TOKEN}&downsample=raw&to=${to}`)).json();
    assert.equal(range.ok, true);
    assert.equal(range.data.device_id, 'em-sim-01');
    assert.equal(range.data.points.length, simStats.telemetry);
  } finally {
    await bridge.stop();
    await mock.close();
    await broker.close();
  }
  assert.equal(JSON.parse(fs.readFileSync(queueFile, 'utf8')).jobs.length, 0, 'queue empty on disk after stop');
});
