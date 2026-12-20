// Datacenter panel data contract v2, ajv validator layer. Pure helpers live in contract-core.js.
import Ajv2020Module from 'ajv/dist/2020.js';
import {
  gatewayTelemetrySchema,
  postBodySchema,
  readingSchema,
  eventSchema,
} from './schemas.generated.js';
import {
  MAX_PAYLOAD_BYTES,
  MAX_POST_BODY_BYTES,
  parseWibTimestamp,
  checkTsWindow,
} from './contract-core.js';

const Ajv2020 = Ajv2020Module.default ?? Ajv2020Module;

export { gatewayTelemetrySchema, postBodySchema, readingSchema, eventSchema };
export * from './contract-core.js';

const SCHEMA_IDS = {
  gateway: gatewayTelemetrySchema.$id,
  'post-body': postBodySchema.$id,
  reading: readingSchema.$id,
  event: eventSchema.$id,
};

function byteLength(raw) {
  return typeof raw === 'string' ? new TextEncoder().encode(raw).length : raw.byteLength;
}

/**
 * validate(kind, msg, opts) -> { ok:true, value } | { ok:false, code, message, errors }.
 * kind: 'gateway' | 'post-body' | 'reading' | 'event'.
 * Untuk 'gateway': setelah schema, tanggal kalender dan jendela waktu diperiksa
 * (opts.nowS, opts.checkTs default true). Hasil harus sama dengan normalizeGatewayPayload.
 */
export function createValidator({ ajv } = {}) {
  const instance = ajv ?? new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  for (const s of [gatewayTelemetrySchema, postBodySchema, readingSchema, eventSchema]) {
    if (!instance.getSchema(s.$id)) instance.addSchema(s);
  }
  const compiled = {};
  for (const [kind, id] of Object.entries(SCHEMA_IDS)) compiled[kind] = instance.getSchema(id);

  function validate(kind, msg, { nowS, checkTs = true } = {}) {
    const fn = compiled[kind];
    if (!fn) throw new Error(`Unknown kind: ${kind}`);
    if (!fn(msg)) {
      const errors = fn.errors ?? [];
      return { ok: false, code: 'SCHEMA_INVALID', message: errors.map((e) => `${e.instancePath || '/'} ${e.message}`).join('; '), errors };
    }
    if (kind === 'gateway') {
      const ts = parseWibTimestamp(msg.timestamp);
      if (ts === null) return { ok: false, code: 'SCHEMA_INVALID', message: '/timestamp tanggal tidak valid', errors: [] };
      if (checkTs) {
        const w = checkTsWindow(ts, nowS ?? Math.floor(Date.now() / 1000));
        if (w) return { ok: false, code: w.code, message: w.message, errors: [] };
      }
    }
    return { ok: true, value: msg };
  }

  /** Teks atau bytes: batas ukuran, parse JSON, lalu validate(). */
  function validateRaw(kind, raw, opts = {}) {
    const limit = kind === 'post-body' ? MAX_POST_BODY_BYTES : MAX_PAYLOAD_BYTES;
    if (byteLength(raw) > limit) return { ok: false, code: 'PAYLOAD_TOO_LARGE', message: `payload melebihi ${limit} byte`, errors: [] };
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    let msg;
    try { msg = JSON.parse(text); } catch (e) {
      return { ok: false, code: 'INVALID_JSON', message: String(e.message), errors: [] };
    }
    return validate(kind, msg, opts);
  }

  return { validate, validateRaw, ajv: instance };
}
