import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createSimulator } from '../src/runner.js';

// Minimal stand-in for an mqtt.js client.
function fakeBroker() {
  const published = [];
  const clients = [];
  function connect(url, opts) {
    const c = new EventEmitter();
    c.connected = false;
    c.opts = opts;
    c.publish = (topic, payload, o, cb) => {
      published.push({ topic, payload: String(payload), ...o });
      cb?.();
    };
    c.end = (force, _o, cb) => {
      c.connected = false;
      c.forced = force === true;
      (typeof _o === 'function' ? _o : cb)?.();
    };
    setImmediate(() => {
      c.connected = true;
      c.emit('connect');
    });
    clients.push(c);
    return c;
  }
  return { connect, published, clients };
}

test('runner: QoS 0 for telemetry, event and online status; LWT QoS 1 retained; wifi drop buffers', async () => {
  const b = fakeBroker();
  const scenario = {
    steps: [
      { after: 0, utility: true, load: 1 },
      { after: 2, wifi: 'down' },
      { after: 1, utility: false },
      { after: 3, wifi: 'up' },
      { after: 2, end: true },
    ],
  };
  const sim = createSimulator({
    connect: b.connect, url: 'mqtt://fake', topicPrefix: 'emon/aaaaaaaaaaaaaaaaaaaaaaaa', intervalMs: 20, timeFactor: 50, scenario, seed: 1,
  }).start();
  const stats = await sim.done;
  const will = b.clients[0].opts.will;
  assert.equal(will.qos, 1);
  assert.equal(will.retain, true);
  assert.equal(JSON.parse(will.payload).state, 'offline');
  assert.ok(b.published.length > 0);
  for (const p of b.published) assert.equal(p.qos, 0, p.topic);
  const status = b.published.filter((p) => p.topic.endsWith('/status'));
  assert.ok(status.every((p) => p.retain === true));
  assert.equal(status.filter((p) => JSON.parse(p.payload).state === 'online').length, 2, 'online at boot and after reconnect');
  assert.equal(b.clients[0].forced, true, 'wifi drop closes without DISCONNECT (LWT)');
  assert.ok(stats.buffered > 0 && stats.flushed === stats.buffered);
  // Buffered events are flushed before buffered telemetry.
  const afterReconnect = b.published.slice(b.published.findLastIndex((p) => p.payload.includes('"online"')) + 1);
  const firstTel = afterReconnect.findIndex((p) => p.topic.endsWith('/telemetry'));
  const lastEv = afterReconnect.findLastIndex((p, i) => i < stats.flushed && p.topic.endsWith('/event'));
  assert.ok(lastEv >= 0 && lastEv < firstTel);
});
