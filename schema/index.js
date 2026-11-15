// Energy monitor data contract v1: schemas, constants, and small pure helpers.
// Runtime dependency: ajv only (peer). Works in Node 22 (import or require) and bundlers.
import Ajv2020Module from 'ajv/dist/2020.js';
import {
  commonSchema,
  telemetrySchema,
  eventSchema,
  statusSchema,
  postBodySchema,
} from './schemas.generated.js';

const Ajv2020 = Ajv2020Module.default ?? Ajv2020Module;

export { commonSchema, telemetrySchema, eventSchema, statusSchema, postBodySchema };

export const SCHEMA_VERSION = 1;
export const SUPPORTED_SCHEMA_VERSIONS = [1];

// ts window applied by the bridge on MQTT receipt (telemetry and event only).
export const TS_MAX_PAST_S = 900;
export const TS_MAX_FUTURE_S = 60;

export const MAX_PAYLOAD_BYTES = 1024;
export const MAX_POST_BODY_BYTES = 512 * 1024;
export const MAX_POST_READINGS = 500;
export const MAX_POST_EVENTS = 100;

export const TOPIC_PREFIX_PATTERN = /^[a-z][a-z0-9-]{0,15}\/[a-z0-9]{24,64}$/;

export const EVENT_TYPES = [
  'boot',
  'ats_transfer',
  'utility_down',
  'utility_restored',
  'battery_low',
  'battery_low_cleared',
  'battery_critical',
  'battery_critical_cleared',
];

export const EVENT_SEVERITY = {
  boot: 'info',
  ats_transfer: 'info',
  utility_down: 'warning',
  utility_restored: 'info',
  battery_low: 'warning',
  battery_low_cleared: 'info',
  battery_critical: 'critical',
  battery_critical_cleared: 'info',
};

export const DOWNSAMPLE_VALUES = ['auto', 'raw', '1m', '5m', '15m', '1h'];
export const DOWNSAMPLE_BUCKET_S = { raw: 0, '1m': 60, '5m': 300, '15m': 900, '1h': 3600 };

const SCHEMA_IDS = {
  telemetry: telemetrySchema.$id,
  event: eventSchema.$id,
  status: statusSchema.$id,
  'post-body': postBodySchema.$id,
};
const TS_CHECKED_KINDS = new Set(['telemetry', 'event']);

export function isValidTopicPrefix(prefix) {
  return typeof prefix === 'string' && TOPIC_PREFIX_PATTERN.test(prefix);
}

export function topicsFor(prefix) {
  if (!isValidTopicPrefix(prefix)) throw new Error('Invalid TOPIC_PREFIX');
  return {
    telemetry: `${prefix}/telemetry`,
    event: `${prefix}/event`,
    status: `${prefix}/status`,
  };
}

/** Returns 'telemetry' | 'event' | 'status' | null. */
export function kindFromTopic(prefix, topic) {
  if (typeof topic !== 'string' || !topic.startsWith(`${prefix}/`)) return null;
  const rest = topic.slice(prefix.length + 1);
  return rest === 'telemetry' || rest === 'event' || rest === 'status' ? rest : null;
}

/**
 * Checks ts against receipt time. Valid when nowS - maxPastS <= ts <= nowS + maxFutureS.
 * Returns null when ok, else { code, message }.
 */
export function checkTsWindow(ts, nowS, { maxPastS = TS_MAX_PAST_S, maxFutureS = TS_MAX_FUTURE_S } = {}) {
  if (ts < nowS - maxPastS) {
    return { code: 'TS_TOO_OLD', message: `ts ${ts} older than ${maxPastS}s before now ${nowS}` };
  }
  if (ts > nowS + maxFutureS) {
    return { code: 'TS_IN_FUTURE', message: `ts ${ts} more than ${maxFutureS}s after now ${nowS}` };
  }
  return null;
}

/** Dedup key. Telemetry and event use separate seq counters, so kind is part of the key. */
export function dedupKey(kind, msg) {
  return `${kind}|${msg.device_id}|${msg.boot_id}|${msg.seq}`;
}

/** Formula injection guard for spreadsheet text cells. Non-strings are returned unchanged. */
export function sanitizeCell(value) {
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) return `'${value}`;
  return value;
}

/**
 * Reverses sanitizeCell for values read back from a cell (doGet JSON). Only strips the
 * apostrophe when it guards one of the formula characters, so "'abc" stays as is.
 */
export function unsanitizeCell(value) {
  if (typeof value === 'string' && /^'[=+\-@\t\r]/.test(value)) return value.slice(1);
  return value;
}

/**
 * Bucket alignment for range and export_csv kind=readings (contract v1.0.1).
 * Bucketed resolutions widen [from, to) outward to whole buckets on the UTC epoch grid;
 * raw (bucketS 0) keeps the requested bounds. The resolution is chosen before aligning.
 */
export function alignRange(fromTs, toTs, bucketS) {
  if (!bucketS) return { from: fromTs, to: toTs };
  return {
    from: Math.floor(fromTs / bucketS) * bucketS,
    to: Math.ceil(toTs / bucketS) * bucketS,
  };
}

// Apps Script error codes and their retryable flag. Apps Script always answers HTTP 200.
export const API_ERROR_RETRYABLE = {
  UNAUTHORIZED: false,
  BAD_REQUEST: false,
  PAYLOAD_TOO_LARGE: false,
  INVALID_ACTION: false,
  INVALID_PARAM: false,
  RANGE_TOO_LARGE: false,
  LOCK_TIMEOUT: true,
  INTERNAL: true,
};

// Web route handler codes: Apps Script codes plus UPSTREAM_UNAVAILABLE (route only).
export const ROUTE_ERROR_RETRYABLE = { ...API_ERROR_RETRYABLE, UPSTREAM_UNAVAILABLE: true };

// HTTP status used by the Next.js route handlers for each error code.
export const ROUTE_ERROR_HTTP_STATUS = {
  INVALID_PARAM: 400,
  INVALID_ACTION: 400,
  BAD_REQUEST: 400,
  RANGE_TOO_LARGE: 413,
  PAYLOAD_TOO_LARGE: 413,
  UNAUTHORIZED: 502,
  INTERNAL: 502,
  LOCK_TIMEOUT: 503,
  UPSTREAM_UNAVAILABLE: 503,
};

function byteLength(raw) {
  if (typeof raw === 'string') return new TextEncoder().encode(raw).length;
  return raw.byteLength;
}

/**
 * Creates validators. validate(kind, msg, opts) -> { ok: true, value } | { ok: false, code, message, errors }.
 * kind: 'telemetry' | 'event' | 'status' | 'post-body'.
 * opts.nowS: receipt time in epoch seconds (default: Date.now()).
 * opts.checkTs: apply ts window (default true for telemetry and event, ignored for others).
 */
export function createValidator({ ajv } = {}) {
  const instance =
    ajv ?? new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  for (const s of [commonSchema, telemetrySchema, eventSchema, statusSchema, postBodySchema]) {
    if (!instance.getSchema(s.$id)) instance.addSchema(s);
  }
  const compiled = {};
  for (const [kind, id] of Object.entries(SCHEMA_IDS)) compiled[kind] = instance.getSchema(id);

  function validate(kind, msg, { nowS, checkTs = true } = {}) {
    const fn = compiled[kind];
    if (!fn) throw new Error(`Unknown kind: ${kind}`);
    if (
      kind !== 'post-body' &&
      msg && typeof msg === 'object' && !Array.isArray(msg) &&
      Number.isInteger(msg.schema_version) &&
      !SUPPORTED_SCHEMA_VERSIONS.includes(msg.schema_version)
    ) {
      return {
        ok: false,
        code: 'UNSUPPORTED_SCHEMA_VERSION',
        message: `schema_version ${msg.schema_version} not supported`,
        errors: [],
      };
    }
    if (!fn(msg)) {
      const errors = fn.errors ?? [];
      const message = errors.map((e) => `${e.instancePath || '/'} ${e.message}`).join('; ');
      return { ok: false, code: 'SCHEMA_INVALID', message, errors };
    }
    if (checkTs && TS_CHECKED_KINDS.has(kind)) {
      const now = nowS ?? Math.floor(Date.now() / 1000);
      const tsErr = checkTsWindow(msg.ts, now);
      if (tsErr) return { ok: false, ...tsErr, errors: [] };
    }
    return { ok: true, value: msg };
  }

  /** Validates a raw MQTT payload or HTTP body (string or bytes): size, JSON parse, then validate(). */
  function validateRaw(kind, raw, opts = {}) {
    const limit = kind === 'post-body' ? MAX_POST_BODY_BYTES : MAX_PAYLOAD_BYTES;
    if (byteLength(raw) > limit) {
      return { ok: false, code: 'PAYLOAD_TOO_LARGE', message: `payload exceeds ${limit} bytes`, errors: [] };
    }
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    let msg;
    try {
      msg = JSON.parse(text);
    } catch (e) {
      return { ok: false, code: 'INVALID_JSON', message: String(e.message), errors: [] };
    }
    return validate(kind, msg, opts);
  }

  return { validate, validateRaw, ajv: instance };
}
