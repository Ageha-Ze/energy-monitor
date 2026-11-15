// Configuration from environment variables only.
import { isValidTopicPrefix } from 'energy-monitor-contract';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

function int(env, name, def, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];
  if (raw === undefined || raw === '') return def;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be a non-negative integer`);
  const v = Number(raw);
  if (v < min || v > max) throw new Error(`${name} must be between ${min} and ${max}`);
  return v;
}

function bool(env, name, def) {
  const raw = env[name];
  if (raw === undefined || raw === '') return def;
  return /^(1|true|yes|on)$/i.test(raw.trim());
}

export function loadConfig(env = process.env) {
  const errors = [];
  const cfg = {};
  const tryGet = (fn) => {
    try {
      return fn();
    } catch (e) {
      errors.push(e.message);
      return undefined;
    }
  };

  cfg.mqttUrl = env.MQTT_URL || 'mqtt://broker.hivemq.com:1883';
  cfg.mqttUsername = env.MQTT_USERNAME || undefined;
  cfg.mqttPassword = env.MQTT_PASSWORD || undefined;
  cfg.mqttClientId = env.MQTT_CLIENT_ID || `emon-bridge-${Math.random().toString(16).slice(2, 10)}`;
  cfg.mqttCleanSession = bool(env, 'MQTT_CLEAN_SESSION', true);
  cfg.mqttKeepaliveS = tryGet(() => int(env, 'MQTT_KEEPALIVE_S', 30, { min: 5, max: 600 }));

  cfg.topicPrefix = env.TOPIC_PREFIX;
  if (!isValidTopicPrefix(cfg.topicPrefix)) {
    errors.push('TOPIC_PREFIX missing or invalid (pattern ^[a-z][a-z0-9-]{0,15}/[a-z0-9]{24,64}$)');
  }

  cfg.appsScriptUrl = env.APPS_SCRIPT_URL;
  if (!cfg.appsScriptUrl || !/^https?:\/\//.test(cfg.appsScriptUrl)) errors.push('APPS_SCRIPT_URL missing or not http(s)');
  cfg.appsScriptToken = env.APPS_SCRIPT_TOKEN;
  if (!TOKEN_PATTERN.test(cfg.appsScriptToken ?? '')) errors.push('APPS_SCRIPT_TOKEN missing or invalid (32..128 chars [A-Za-z0-9_-])');

  cfg.batchIntervalMs = tryGet(() => int(env, 'BATCH_INTERVAL_MS', 15000, { min: 100 }));
  cfg.maxBatchReadings = tryGet(() => int(env, 'MAX_BATCH_READINGS', 500, { min: 1, max: 500 }));
  cfg.maxBatchEvents = tryGet(() => int(env, 'MAX_BATCH_EVENTS', 100, { min: 1, max: 100 }));
  cfg.queueFile = env.QUEUE_FILE || './data/queue.json';
  cfg.queueMaxItems = tryGet(() => int(env, 'QUEUE_MAX_ITEMS', 50000, { min: 10 }));
  cfg.retryBaseMs = tryGet(() => int(env, 'RETRY_BASE_MS', 2000, { min: 1 }));
  cfg.retryMaxMs = tryGet(() => int(env, 'RETRY_MAX_MS', 300000, { min: 1 }));
  cfg.retryUnauthorizedMs = tryGet(() => int(env, 'RETRY_UNAUTHORIZED_MS', 600000, { min: 1 }));
  cfg.httpTimeoutMs = tryGet(() => int(env, 'HTTP_TIMEOUT_MS', 30000, { min: 100 }));
  cfg.dedupTtlMs = tryGet(() => int(env, 'DEDUP_TTL_MS', 1800000, { min: 1000 }));
  cfg.dedupMaxKeys = tryGet(() => int(env, 'DEDUP_MAX_KEYS', 20000, { min: 100 }));
  cfg.statsIntervalMs = tryGet(() => int(env, 'STATS_INTERVAL_MS', 60000, { min: 0 }));
  cfg.logLevel = env.LOG_LEVEL || 'info';
  cfg.logFormat = env.LOG_FORMAT === 'json' ? 'json' : 'text';

  if (errors.length) {
    const err = new Error(`Invalid configuration:\n  - ${errors.join('\n  - ')}`);
    err.configErrors = errors;
    throw err;
  }
  return cfg;
}

/** Config summary safe for logs (no token, no password, URL without query). */
export function describeConfig(cfg) {
  let appsScript = 'invalid';
  try {
    const u = new URL(cfg.appsScriptUrl);
    appsScript = `${u.protocol}//${u.host}${u.pathname.replace(/\/s\/[^/]+\//, '/s/***/')}`;
  } catch {}
  let mqtt = cfg.mqttUrl;
  try {
    const u = new URL(cfg.mqttUrl);
    mqtt = `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {}
  return {
    mqtt,
    topicPrefix: cfg.topicPrefix.split('/')[0] + '/***',
    appsScript,
    batchIntervalMs: cfg.batchIntervalMs,
    queueFile: cfg.queueFile,
  };
}
