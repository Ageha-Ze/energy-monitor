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

import {
  SCHEMA_VERSION,
  SUPPORTED_SCHEMA_VERSIONS,
  TS_MAX_PAST_S,
  TS_MAX_FUTURE_S,
  MAX_PAYLOAD_BYTES,
  MAX_POST_BODY_BYTES,
  MAX_POST_READINGS,
  MAX_POST_EVENTS,
  TOPIC_PREFIX_PATTERN,
  EVENT_TYPES,
  EVENT_SEVERITY,
  DOWNSAMPLE_VALUES,
  DOWNSAMPLE_BUCKET_S,
  isValidTopicPrefix,
  topicsFor,
  kindFromTopic,
  checkTsWindow,
  dedupKey,
  sanitizeCell,
  unsanitizeCell,
  alignRange,
  API_ERROR_RETRYABLE,
  ROUTE_ERROR_RETRYABLE,
  ROUTE_ERROR_HTTP_STATUS,
} from './contract-core.js';

export * from './contract-core.js';

const SCHEMA_IDS = {
  telemetry: telemetrySchema.$id,
  event: eventSchema.$id,
  status: statusSchema.$id,
  'post-body': postBodySchema.$id,
};
const TS_CHECKED_KINDS = new Set(['telemetry', 'event']);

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
