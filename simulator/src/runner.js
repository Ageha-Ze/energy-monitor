// Connects the engine to an MQTT broker. The MQTT `connect` function is injected
// (mqtt.connect from the CLI, or from another package in integration tests), so this
// module has no package imports.
import { createEngine } from './engine.js';
import { createOutbox } from './outbox.js';
import { createRng, randomBootId } from './rng.js';

export function createSimulator({
  connect,
  url,
  mqttOptions = {},
  topicPrefix,
  deviceId = 'em-sim-01',
  fwVersion = '1.0.0-sim',
  intervalMs = 2000,
  timeFactor = null,
  scenario,
  loop = false,
  initialSoc = 95,
  seed,
  nowMs = Date.now,
  log = () => {},
}) {
  const random = createRng(seed ?? Date.now());
  const bootId = randomBootId(random);
  const topics = {
    telemetry: `${topicPrefix}/telemetry`,
    event: `${topicPrefix}/event`,
    status: `${topicPrefix}/status`,
  };
  const offlinePayload = JSON.stringify({ schema_version: 1, state: 'offline', device_id: deviceId, boot_id: bootId });
  const engine = createEngine({ deviceId, bootId, fwVersion, intervalMs, timeFactor, scenario, loop, initialSoc, random, log });
  const outbox = createOutbox();
  const stats = { telemetry: 0, events: [], corrupt: [], buffered: 0, flushed: 0, ticks: 0 };

  let client = null;
  let wifiDown = false;
  let booted = false;
  let timer = null;
  let finished = false;
  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));

  function publish(msg) {
    const payload = msg.raw ?? JSON.stringify(msg.body);
    // Contract 1.0.1: the device (PubSubClient) publishes everything QoS 0; only the LWT is QoS 1.
    client.publish(topics[msg.kind], payload, { qos: 0, retain: false });
  }

  function onlineStatus() {
    return JSON.stringify({
      schema_version: 1,
      state: 'online',
      device_id: deviceId,
      boot_id: bootId,
      ts: Math.floor(nowMs() / 1000),
      fw_version: fwVersion,
    });
  }

  function openClient() {
    const c = connect(url, {
      clientId: `${deviceId}-${bootId}-${Math.floor(random() * 1e6)}`,
      keepalive: 15,
      clean: true,
      reconnectPeriod: 2000,
      will: { topic: topics.status, payload: offlinePayload, qos: 1, retain: true },
      ...mqttOptions,
    });
    c.on('connect', () => {
      // Boot order (contract): status online, boot event, then telemetry.
      c.publish(topics.status, onlineStatus(), { qos: 0, retain: true });
      log('info', `mqtt connected, status online (boot_id ${bootId})`);
      if (!booted) {
        booted = true;
        for (const m of engine.boot(nowMs())) send(m);
        timer = setInterval(tick, intervalMs);
      }
      const pending = outbox.drain(Math.floor(nowMs() / 1000));
      if (pending.length) {
        log('info', `sending ${pending.length} buffered messages (events first)`);
        stats.flushed += pending.length;
        for (const m of pending) publish(m);
      }
    });
    c.on('error', (e) => log('error', `mqtt error: ${e.message}`));
    c.on('offline', () => !wifiDown && log('warn', 'mqtt offline, buffering'));
    return c;
  }

  function send(m) {
    if (m.kind === 'event' && !m.raw) stats.events.push(m.body.type);
    if (m.kind === 'telemetry' && !m.raw) stats.telemetry += 1;
    if (m.corrupt) stats.corrupt.push({ name: m.corrupt, expect: m.expect });
    if (!wifiDown && client?.connected) {
      publish(m);
    } else {
      // Corrupted payloads are a transport-level test; do not buffer them.
      if (m.raw) return;
      outbox.push(m);
      stats.buffered += 1;
    }
  }

  function tick() {
    if (finished) return;
    stats.ticks += 1;
    const r = engine.tick(nowMs());
    for (const n of r.notes) log('info', n);
    if (r.wifi === 'down' && !wifiDown) {
      wifiDown = true;
      // Abrupt close without DISCONNECT so the broker publishes the LWT, like a lost WiFi link.
      client.end(true);
      log('warn', 'wifi down (connection dropped, broker sends LWT)');
    }
    for (const m of r.messages) {
      if (m.kind === 'event' && !m.raw) log('info', `event ${m.body.type} seq=${m.body.seq} ${m.body.detail}`);
      send(m);
    }
    if (r.wifi === 'up' && wifiDown) {
      wifiDown = false;
      log('info', 'wifi up, reconnecting');
      client = openClient();
    }
    if (r.done) finish();
  }

  async function finish() {
    if (finished) return;
    finished = true;
    if (timer) clearInterval(timer);
    timer = null;
    if (client && client.connected) {
      // Deliberate disconnect: publish the offline payload manually (allowed by the contract).
      await new Promise((r) => client.publish(topics.status, offlinePayload, { qos: 0, retain: true }, () => r()));
      await new Promise((r) => client.end(false, {}, () => r()));
    } else if (client) {
      client.end(true);
    }
    log('info', `done: ${stats.telemetry} telemetry, ${stats.events.length} events, ${stats.corrupt.length} corrupt`);
    resolveDone(stats);
  }

  return {
    bootId,
    topics,
    stats,
    done,
    engine,
    start() {
      client = openClient();
      return this;
    },
    stop: finish,
  };
}
