// Wires MQTT -> pipeline -> batcher / queue -> dispatcher -> Apps Script.
import mqtt from 'mqtt';
import { createValidator, topicsFor } from 'energy-monitor-contract';
import { createDedup } from './dedup.js';
import { createGuard, createLogThrottle } from './guard.js';
import { createPipeline } from './pipeline.js';
import { createBatcher } from './batcher.js';
import { createQueue } from './queue.js';
import { createSender } from './sender.js';
import { createDispatcher } from './dispatcher.js';
import { snippet } from './logger.js';

export function createBridge(cfg, { log, mqttConnect = mqtt.connect, fetchFn = globalThis.fetch, nowMs = Date.now } = {}) {
  const stats = {
    received: { telemetry: 0, event: 0, status: 0 },
    accepted: { telemetry: 0, event: 0 },
    duplicate: { telemetry: 0, event: 0 },
    rejected: {}, // code -> count
    limited: { NOT_ALLOWED: 0, RATE_LIMITED: 0, BOOT_LIMIT: 0 },
    status: { online: 0, offline: 0, stale_offline: 0 },
    sent_ok: 0,
    send_failed: 0,
    dropped_batches: 0,
  };

  const queue = createQueue({ file: cfg.queueFile, maxItems: cfg.queueMaxItems, log: log.child('queue') });
  const dedup = createDedup({ ttlMs: cfg.dedupTtlMs, maxKeys: cfg.dedupMaxKeys });
  // Missing guard fields (tests building cfg by hand) fall back to the guard defaults.
  const guard = createGuard({
    allowedDeviceIds: cfg.allowedDeviceIds ?? [],
    telemetryPerS: cfg.rateTelemetryPerS,
    telemetryBurst: cfg.rateTelemetryBurst,
    eventsPerMin: cfg.rateEventsPerMin,
    eventsBurst: cfg.rateEventsBurst,
    newBootsPerHour: cfg.maxNewBootsPerHour,
    nowMs,
  });
  const limitLog = createLogThrottle({ intervalMs: cfg.limitLogIntervalMs ?? 60000, nowMs });
  const pipeline = createPipeline({ topicPrefix: cfg.topicPrefix, validator: createValidator(), dedup, guard, nowMs });
  const post = createSender({ url: cfg.appsScriptUrl, token: cfg.appsScriptToken, timeoutMs: cfg.httpTimeoutMs, fetchFn });
  const dispatcher = createDispatcher({
    queue,
    post,
    token: cfg.appsScriptToken,
    log: log.child('send'),
    retryBaseMs: cfg.retryBaseMs,
    retryMaxMs: cfg.retryMaxMs,
    retryUnauthorizedMs: cfg.retryUnauthorizedMs,
    onResult: (res) => {
      if (res.outcome === 'ok') stats.sent_ok += 1;
      else if (res.outcome === 'drop') stats.dropped_batches += 1;
      else if (res.outcome !== 'split') stats.send_failed += 1;
    },
  });
  const batcher = createBatcher({
    maxReadings: cfg.maxBatchReadings,
    onBatch: (readings) => {
      queue.push(readings, []);
      dispatcher.kick();
    },
  });

  const lastStatus = new Map(); // device_id -> status
  let client = null;
  let statsTimer = null;

  function onMessage(topic, payload) {
    const r = pipeline.handle(topic, payload);
    if (r.kind) stats.received[r.kind] += 1;
    switch (r.result) {
      case 'accepted':
        stats.accepted[r.kind] += 1;
        if (r.kind === 'telemetry') {
          batcher.add(r.value);
        } else {
          // Events are sent right away in their own job (readings: []).
          queue.push([], [r.value]);
          log.info('event', { type: r.value.type, device_id: r.value.device_id, seq: r.value.seq });
          dispatcher.kick();
        }
        break;
      case 'duplicate':
        stats.duplicate[r.kind] += 1;
        log.debug('duplicate dropped', { kind: r.kind, seq: r.value.seq });
        break;
      case 'rejected':
        stats.rejected[r.code] = (stats.rejected[r.code] ?? 0) + 1;
        log.warn('rejected', { kind: r.kind, code: r.code, detail: snippet(r.message, 120), payload: snippet(payload) });
        break;
      case 'limited': {
        stats.limited[r.code] += 1;
        const hit = limitLog.hit(`${r.code}|${r.value.device_id}`);
        if (hit) {
          log.warn('dropped by guard', {
            code: r.code,
            kind: r.kind,
            device_id: r.value.device_id,
            boot_id: r.value.boot_id,
            ...(hit.suppressed ? { suppressed_since_last_log: hit.suppressed } : {}),
          });
        }
        break;
      }
      case 'status': {
        const s = r.value;
        const prev = lastStatus.get(s.device_id);
        // Offline from an older boot after a newer online is stale (contract).
        if (s.state === 'offline' && prev && prev.state === 'online' && prev.boot_id !== s.boot_id) {
          stats.status.stale_offline += 1;
          log.info('status offline for old boot ignored', { device_id: s.device_id, boot_id: s.boot_id });
          break;
        }
        lastStatus.set(s.device_id, s);
        stats.status[s.state] += 1;
        log.info(`device ${s.state}`, { device_id: s.device_id, boot_id: s.boot_id, ...(s.fw_version ? { fw: s.fw_version } : {}) });
        break;
      }
      default:
        break;
    }
  }

  function logStats() {
    log.info('stats', {
      received: stats.received,
      accepted: stats.accepted,
      duplicate: stats.duplicate,
      rejected: stats.rejected,
      limited: stats.limited,
      queue_jobs: queue.length,
      queue_items: queue.items,
      pending_readings: batcher.pending,
      send_failures_in_row: dispatcher.failures,
    });
  }

  return {
    stats,
    queue,
    dispatcher,
    batcher,
    async start() {
      if (!guard.allowlistEnabled) {
        log.warn('ALLOWED_DEVICE_IDS is empty: accepting every device_id (set it in production)');
      }
      const restored = queue.load();
      if (restored) log.info('queue restored from disk', { jobs: restored, items: queue.items });

      const topics = topicsFor(cfg.topicPrefix);
      client = mqttConnect(cfg.mqttUrl, {
        clientId: cfg.mqttClientId,
        username: cfg.mqttUsername,
        password: cfg.mqttPassword,
        clean: cfg.mqttCleanSession,
        keepalive: cfg.mqttKeepaliveS,
        reconnectPeriod: 5000,
        connectTimeout: 15000,
      });
      client.on('connect', () => {
        log.info('mqtt connected');
        client.subscribe(
          { [topics.telemetry]: { qos: 0 }, [topics.event]: { qos: 1 }, [topics.status]: { qos: 1 } },
          (err) => {
            if (err) log.error('subscribe failed', { error: err.message });
            else log.info('subscribed', { topics: ['telemetry', 'event', 'status'] });
          },
        );
      });
      client.on('reconnect', () => log.warn('mqtt reconnecting'));
      client.on('offline', () => log.warn('mqtt offline'));
      client.on('error', (e) => log.error('mqtt error', { error: e.message }));
      client.on('message', onMessage);

      batcher.start(cfg.batchIntervalMs);
      if (cfg.statsIntervalMs > 0) {
        statsTimer = setInterval(logStats, cfg.statsIntervalMs);
        statsTimer.unref?.();
      }
      dispatcher.kick();
      await new Promise((resolve) => {
        if (client.connected) return resolve();
        client.once('connect', resolve);
        // Do not block startup forever; mqtt.js keeps reconnecting in the background.
        setTimeout(resolve, 15000).unref?.();
      });
    },
    /** Graceful stop: stop MQTT, flush pending telemetry into the queue, wait in-flight send, save. */
    async stop() {
      if (statsTimer) clearInterval(statsTimer);
      batcher.stop();
      if (client) await new Promise((resolve) => client.end(false, {}, resolve));
      batcher.flush();
      await dispatcher.stop();
      queue.save();
      logStats();
      log.info('bridge stopped, queue saved', { jobs: queue.length, items: queue.items });
    },
    /** Flushes pending telemetry now and triggers sending (used by tests and shutdown). */
    flushNow() {
      batcher.flush();
      dispatcher.kick();
    },
    /** True when nothing is buffered, queued, or in flight. */
    get idle() {
      return batcher.pending === 0 && queue.length === 0 && !dispatcher.busy;
    },
  };
}
