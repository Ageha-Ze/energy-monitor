/**
 * Lib.gs: pure logic for the energy monitor Apps Script (contract v1).
 *
 * No Apps Script service (SpreadsheetApp, CacheService, ...) is used in this file,
 * so it can be loaded in Node for unit tests (see test/load.js). Apps Script loads
 * every .gs file into one global scope, so Code.gs calls these functions directly.
 * Only `var` and function declarations at top level, to keep both runtimes happy.
 */

var SCHEMA_VERSION = 1;
var SUPPORTED_SCHEMA_VERSIONS = [1];
var TS_MAX_FUTURE_S = 60;

var MAX_POST_BODY_BYTES = 512 * 1024;
var MAX_POST_READINGS = 500;
var MAX_POST_EVENTS = 100;
var MAX_REJECTED_ITEMS = 50;
var MAX_RANGE_POINTS = 6000;
var MAX_EXPORT_ROWS = 50000;
var MAX_EVENTS_LIMIT = 500;
var DEFAULT_EVENTS_LIMIT = 100;

// Minutes are aggregated only after they ended this long ago (bridge ts window + margin).
var AGG_SETTLE_S = 1200;
// Dedup: max seq ranges kept per stream (kind, device, boot), and stream max idle age.
var DEDUP_MAX_RANGES = 200;
var DEDUP_STREAM_MAX_AGE_S = 2 * 86400;
var DEDUP_MAX_STREAMS = 1000;
var DEDUP_PROP_PREFIX = 'dd|';
// doPost trims the oldest streams once the count passes PRUNE_AT, down to PRUNE_TO, at most PRUNE_MAX deletes per request.
var DEDUP_POST_PRUNE_AT = 950;
var DEDUP_POST_PRUNE_TO = 900;
var DEDUP_POST_PRUNE_MAX = 100;

var TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
var DEVICE_ID_PATTERN = /^[a-z][a-z0-9-]{2,31}$/;
var BOOT_ID_PATTERN = /^[0-9a-f]{8}$/;
var SHORT_TEXT_PATTERN = /^[^\u0000-\u001F\u007F]*$/;

var EVENT_TYPES = [
  'boot',
  'ats_transfer',
  'utility_down',
  'utility_restored',
  'battery_low',
  'battery_low_cleared',
  'battery_critical',
  'battery_critical_cleared'
];

var EVENT_SEVERITY = {
  boot: 'info',
  ats_transfer: 'info',
  utility_down: 'warning',
  utility_restored: 'info',
  battery_low: 'warning',
  battery_low_cleared: 'info',
  battery_critical: 'critical',
  battery_critical_cleared: 'info'
};

var DOWNSAMPLE_VALUES = ['auto', 'raw', '1m', '5m', '15m', '1h'];
var DOWNSAMPLE_BUCKET_S = { raw: 0, '1m': 60, '5m': 300, '15m': 900, '1h': 3600 };

var ERROR_RETRYABLE = {
  UNAUTHORIZED: false,
  BAD_REQUEST: false,
  PAYLOAD_TOO_LARGE: false,
  INVALID_ACTION: false,
  INVALID_PARAM: false,
  RANGE_TOO_LARGE: false,
  LOCK_TIMEOUT: true,
  INTERNAL: true
};

var SHEET_READINGS = 'readings';
var SHEET_READINGS_1M = 'readings_1m';
var SHEET_EVENTS = 'events';

var READINGS_HEADER = [
  'ts', 'time', 'device_id', 'boot_id', 'seq',
  'utility_v', 'utility_i', 'utility_p',
  'battery_v', 'battery_i', 'battery_p',
  'load_p', 'active_source', 'load_level', 'soc_pct', 'energy_wh_remaining', 'runtime_min_est',
  'alarm_utility_down', 'alarm_battery_low', 'alarm_battery_critical',
  'rssi', 'uptime_s', 'received_at', 'schema_version'
];

var READINGS_1M_HEADER = [
  'bucket_ts', 'time', 'device_id', 'n',
  'utility_v', 'utility_i', 'utility_p',
  'battery_v', 'battery_i', 'battery_p',
  'load_p', 'active_source', 'load_level', 'soc_pct', 'energy_wh_remaining', 'runtime_min_est',
  'alarm_utility_down', 'alarm_battery_low', 'alarm_battery_critical', 'rssi'
];

var EVENTS_HEADER = [
  'ts', 'time', 'device_id', 'boot_id', 'seq', 'type', 'severity', 'detail',
  'snap_utility_v', 'snap_battery_v', 'snap_battery_i', 'snap_load_p', 'snap_soc_pct', 'snap_active_source',
  'received_at', 'schema_version'
];

// 1-based column numbers of plain text columns (setNumberFormat('@')).
var READINGS_TEXT_COLS = [3, 4, 13];
var READINGS_1M_TEXT_COLS = [3, 12];
var EVENTS_TEXT_COLS = [3, 4, 6, 7, 8, 14];

var CSV_READINGS_HEADER = [
  'ts', 'time_utc', 'time_wib', 'device_id', 'n',
  'utility_v', 'utility_i', 'utility_p', 'battery_v', 'battery_i', 'battery_p',
  'load_p', 'active_source', 'load_level', 'soc_pct', 'energy_wh_remaining', 'runtime_min_est',
  'alarm_utility_down', 'alarm_battery_low', 'alarm_battery_critical', 'rssi'
];

var CSV_EVENTS_HEADER = [
  'ts', 'time_utc', 'time_wib', 'device_id', 'boot_id', 'seq', 'type', 'severity', 'detail',
  'utility_v', 'battery_v', 'battery_i', 'load_p', 'soc_pct', 'active_source'
];

// ---------------------------------------------------------------------------
// Errors and response envelopes
// ---------------------------------------------------------------------------

/** Error carrying an API error code; thrown deep in handlers, mapped to an envelope at the top. */
function apiError(code, message) {
  var err = new Error(message);
  err.apiCode = code;
  return err;
}

function metaFor(nowS, cached) {
  return { schema_version: SCHEMA_VERSION, server_ts: nowS, cached: !!cached };
}

function successEnvelope(data, nowS, cached) {
  return { ok: true, data: data, meta: metaFor(nowS, cached) };
}

function errorEnvelope(code, message, nowS) {
  return {
    ok: false,
    error: { code: code, message: String(message), retryable: ERROR_RETRYABLE[code] === true },
    meta: metaFor(nowS, false)
  };
}

/** Success JSON built from an already serialized data string (used for cache hits). */
function successJsonFromDataJson(dataJson, nowS, cached) {
  return '{"ok":true,"data":' + dataJson + ',"meta":' + JSON.stringify(metaFor(nowS, cached)) + '}';
}

// ---------------------------------------------------------------------------
// Sanitizing, encoding, tokens
// ---------------------------------------------------------------------------

/** Formula injection guard, same rule as sanitizeCell in schema/index.js. */
function sanitizeCell(value) {
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) return "'" + value;
  return value;
}

function sanitizeRow(row) {
  var out = new Array(row.length);
  for (var i = 0; i < row.length; i++) out[i] = sanitizeCell(row[i]);
  return out;
}

/** Reverses sanitizeCell when a stored cell keeps the guard apostrophe. */
function unsanitizeCell(value) {
  if (typeof value === 'string' && /^'[=+\-@\t\r]/.test(value)) return value.slice(1);
  return value;
}

function utf8ByteLength(s) {
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      var d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { n += 4; i++; } else n += 3;
    } else n += 3;
  }
  return n;
}

/** Compares full strings without early exit on the first differing char. */
function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  var diff = a.length ^ b.length;
  var len = Math.max(a.length, b.length);
  for (var i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  }
  return diff === 0;
}

/** Parses the API_TOKENS property (comma separated). Entries not matching the token pattern are ignored. */
function parseTokenList(raw) {
  if (typeof raw !== 'string') return [];
  return raw.split(',').map(function (t) { return t.trim(); }).filter(function (t) {
    return TOKEN_PATTERN.test(t);
  });
}

function tokenMatches(provided, rawTokenList) {
  if (typeof provided !== 'string' || !TOKEN_PATTERN.test(provided)) return false;
  var tokens = parseTokenList(rawTokenList);
  var ok = false;
  for (var i = 0; i < tokens.length; i++) {
    if (constantTimeEqual(provided, tokens[i])) ok = true;
  }
  return ok;
}

// ---------------------------------------------------------------------------
// Validation (manual equivalent of schema/telemetry.schema.json and event.schema.json)
// ---------------------------------------------------------------------------

function numSpec(min, max) { return { type: 'number', minimum: min, maximum: max }; }
function intSpec(min, max) { return { type: 'integer', minimum: min, maximum: max }; }

var TS_SPEC = intSpec(1700000000, 4102444800);
var SEQ_SPEC = intSpec(0, 4294967295);
var SOURCE_SPEC = { type: 'string', enum: ['utility', 'battery'] };

var TELEMETRY_SPEC = {
  type: 'object',
  required: ['schema_version', 'ts', 'device_id', 'boot_id', 'seq', 'utility', 'battery', 'load_p',
    'active_source', 'load_level', 'soc_pct', 'energy_wh_remaining', 'runtime_min_est', 'alarms',
    'rssi', 'uptime_s'],
  properties: {
    schema_version: { type: 'integer', constValue: 1 },
    ts: TS_SPEC,
    device_id: { type: 'string', pattern: DEVICE_ID_PATTERN },
    boot_id: { type: 'string', pattern: BOOT_ID_PATTERN },
    seq: SEQ_SPEC,
    utility: {
      type: 'object',
      required: ['v', 'i', 'p'],
      properties: { v: numSpec(0, 26), i: numSpec(-0.1, 3.2), p: numSpec(-5, 85) }
    },
    battery: {
      type: 'object',
      required: ['v', 'i', 'p'],
      properties: { v: numSpec(0, 20), i: numSpec(-3.2, 3.2), p: numSpec(-70, 70) }
    },
    load_p: numSpec(0, 85),
    active_source: SOURCE_SPEC,
    load_level: { type: 'integer', enum: [1, 2] },
    soc_pct: numSpec(0, 100),
    energy_wh_remaining: numSpec(0, 84),
    runtime_min_est: { type: ['number', 'null'], minimum: 0, maximum: 10080 },
    alarms: {
      type: 'object',
      required: ['utility_down', 'battery_low', 'battery_critical'],
      properties: {
        utility_down: { type: 'boolean' },
        battery_low: { type: 'boolean' },
        battery_critical: { type: 'boolean' }
      }
    },
    rssi: intSpec(-127, 0),
    uptime_s: intSpec(0, 4294967295)
  }
};

var EVENT_SPEC = {
  type: 'object',
  required: ['schema_version', 'ts', 'device_id', 'boot_id', 'seq', 'type', 'detail', 'snapshot'],
  properties: {
    schema_version: { type: 'integer', constValue: 1 },
    ts: TS_SPEC,
    device_id: { type: 'string', pattern: DEVICE_ID_PATTERN },
    boot_id: { type: 'string', pattern: BOOT_ID_PATTERN },
    seq: SEQ_SPEC,
    type: { type: 'string', enum: EVENT_TYPES },
    detail: { type: 'string', maxLength: 120, pattern: SHORT_TEXT_PATTERN },
    snapshot: {
      type: 'object',
      required: ['utility_v', 'battery_v', 'battery_i', 'load_p', 'soc_pct', 'active_source'],
      properties: {
        utility_v: numSpec(0, 26),
        battery_v: numSpec(0, 20),
        battery_i: numSpec(-3.2, 3.2),
        load_p: numSpec(0, 85),
        soc_pct: numSpec(0, 100),
        active_source: SOURCE_SPEC
      }
    }
  }
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function matchesType(type, v) {
  switch (type) {
    case 'object': return isPlainObject(v);
    case 'integer': return typeof v === 'number' && isFinite(v) && Math.floor(v) === v;
    case 'number': return typeof v === 'number' && isFinite(v);
    case 'string': return typeof v === 'string';
    case 'boolean': return typeof v === 'boolean';
    case 'null': return v === null;
  }
  return false;
}

/** Minimal JSON Schema subset interpreter. Messages follow ajv wording. */
function checkSpec(spec, value, path, errors) {
  var types = Array.isArray(spec.type) ? spec.type : [spec.type];
  var typeOk = false;
  for (var t = 0; t < types.length; t++) if (matchesType(types[t], value)) typeOk = true;
  if (!typeOk) {
    errors.push((path || '/') + ' must be ' + types.join(','));
    return;
  }
  if (value === null) return;
  if (spec.constValue !== undefined && value !== spec.constValue) {
    errors.push((path || '/') + ' must be equal to constant');
  }
  if (spec.enum && spec.enum.indexOf(value) < 0) {
    errors.push((path || '/') + ' must be equal to one of the allowed values');
  }
  if (typeof value === 'number') {
    if (spec.minimum !== undefined && value < spec.minimum) errors.push(path + ' must be >= ' + spec.minimum);
    if (spec.maximum !== undefined && value > spec.maximum) errors.push(path + ' must be <= ' + spec.maximum);
  }
  if (typeof value === 'string') {
    // maxLength counts code points like ajv.
    if (spec.maxLength !== undefined && Array.from(value).length > spec.maxLength) {
      errors.push(path + ' must NOT have more than ' + spec.maxLength + ' characters');
    }
    if (spec.pattern && !spec.pattern.test(value)) {
      errors.push(path + ' must match pattern "' + spec.pattern.source + '"');
    }
  }
  if (isPlainObject(value) && spec.properties) {
    for (var r = 0; r < spec.required.length; r++) {
      if (!Object.prototype.hasOwnProperty.call(value, spec.required[r])) {
        errors.push((path || '/') + " must have required property '" + spec.required[r] + "'");
      }
    }
    var keys = Object.keys(value);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (!Object.prototype.hasOwnProperty.call(spec.properties, key)) {
        errors.push((path || '/') + ' must NOT have additional properties');
      } else {
        checkSpec(spec.properties[key], value[key], path + '/' + key, errors);
      }
    }
  }
}

/** Schema-only validation. Returns { ok: true } or { ok: false, code, message, errors }. */
function validateSchema(kind, item) {
  if (
    isPlainObject(item) &&
    typeof item.schema_version === 'number' && Math.floor(item.schema_version) === item.schema_version &&
    SUPPORTED_SCHEMA_VERSIONS.indexOf(item.schema_version) < 0
  ) {
    return {
      ok: false,
      code: 'UNSUPPORTED_SCHEMA_VERSION',
      message: 'schema_version ' + item.schema_version + ' not supported',
      errors: []
    };
  }
  var spec = kind === 'telemetry' ? TELEMETRY_SPEC : EVENT_SPEC;
  var errors = [];
  checkSpec(spec, item, '', errors);
  if (errors.length) {
    var message = errors.join('; ');
    if (message.length > 300) message = message.slice(0, 297) + '...';
    return { ok: false, code: 'SCHEMA_INVALID', message: message, errors: errors };
  }
  return { ok: true };
}

/** Item validation as applied by Apps Script: schema plus ts not in the future. No "too old" limit. */
function validateItem(kind, item, nowS) {
  var res = validateSchema(kind, item);
  if (!res.ok) return res;
  if (item.ts > nowS + TS_MAX_FUTURE_S) {
    return {
      ok: false,
      code: 'TS_IN_FUTURE',
      message: 'ts ' + item.ts + ' more than ' + TS_MAX_FUTURE_S + 's after server time ' + nowS,
      errors: []
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// doPost body
// ---------------------------------------------------------------------------

/** Size check and JSON parse. Returns { ok, body } or { ok: false, code, message }. */
function parseJsonBody(contents) {
  if (typeof contents !== 'string' || contents.length === 0) {
    return { ok: false, code: 'BAD_REQUEST', message: 'body kosong atau bukan teks' };
  }
  if (utf8ByteLength(contents) > MAX_POST_BODY_BYTES) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'body melebihi ' + MAX_POST_BODY_BYTES + ' byte' };
  }
  var body;
  try {
    body = JSON.parse(contents);
  } catch (e) {
    return { ok: false, code: 'BAD_REQUEST', message: 'body bukan JSON yang valid' };
  }
  if (!isPlainObject(body)) return { ok: false, code: 'BAD_REQUEST', message: 'body harus objek JSON' };
  return { ok: true, body: body };
}

/** Shape check after authentication. Returns null or { code, message }. */
function checkPostShape(body) {
  if (!Array.isArray(body.readings) || !Array.isArray(body.events)) {
    return { code: 'BAD_REQUEST', message: 'readings dan events wajib berupa array' };
  }
  var keys = Object.keys(body);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i] !== 'token' && keys[i] !== 'readings' && keys[i] !== 'events') {
      return { code: 'BAD_REQUEST', message: 'properti tidak dikenal: ' + keys[i] };
    }
  }
  if (body.readings.length > MAX_POST_READINGS) {
    return { code: 'PAYLOAD_TOO_LARGE', message: 'readings melebihi ' + MAX_POST_READINGS + ' item' };
  }
  if (body.events.length > MAX_POST_EVENTS) {
    return { code: 'PAYLOAD_TOO_LARGE', message: 'events melebihi ' + MAX_POST_EVENTS + ' item' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dedup: per stream (kind, device_id, boot_id) a sorted list of inclusive seq ranges
// ---------------------------------------------------------------------------

function dedupKey(kind, msg) {
  return kind + '|' + msg.device_id + '|' + msg.boot_id + '|' + msg.seq;
}

function dedupPropKey(kind, deviceId, bootId) {
  return DEDUP_PROP_PREFIX + kind + '|' + deviceId + '|' + bootId;
}

function parseSeqState(raw) {
  if (typeof raw !== 'string' || !raw) return { u: 0, r: [] };
  try {
    var o = JSON.parse(raw);
    if (o && Array.isArray(o.r) && typeof o.u === 'number') return o;
  } catch (e) { /* corrupt state: start over */ }
  return { u: 0, r: [] };
}

function seqSetHas(ranges, seq) {
  var lo = 0;
  var hi = ranges.length - 1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (seq < ranges[mid][0]) hi = mid - 1;
    else if (seq > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Returns a new sorted, merged range list including seq. */
function seqSetAdd(ranges, seq) {
  var out = [];
  var inserted = false;
  for (var i = 0; i < ranges.length; i++) {
    var r = ranges[i];
    if (!inserted && seq < r[0]) { out.push([seq, seq]); inserted = true; }
    out.push([r[0], r[1]]);
  }
  if (!inserted) out.push([seq, seq]);
  var merged = [];
  for (var j = 0; j < out.length; j++) {
    var last = merged[merged.length - 1];
    if (last && out[j][0] <= last[1] + 1) last[1] = Math.max(last[1], out[j][1]);
    else merged.push(out[j]);
  }
  return merged;
}

/** Keeps the highest ranges (most recent seq) when a stream fragments too much. */
function seqSetTrim(ranges, maxRanges) {
  return ranges.length > maxRanges ? ranges.slice(ranges.length - maxRanges) : ranges;
}

/** Returns property keys of dedup streams to delete (idle too long, corrupt, or over the stream cap). */
function dedupKeysToPrune(props, nowS, maxAgeS, maxStreams) {
  var live = [];
  var drop = [];
  Object.keys(props).forEach(function (k) {
    if (k.indexOf(DEDUP_PROP_PREFIX) !== 0) return;
    var st = parseSeqState(props[k]);
    if (!st.u || st.u < nowS - maxAgeS) drop.push(k);
    else live.push({ k: k, u: st.u });
  });
  live.sort(function (a, b) { return b.u - a.u; });
  for (var i = maxStreams; i < live.length; i++) drop.push(live[i].k);
  return drop;
}

/**
 * Keys doPost should delete before saving updates: none while the stream count (existing plus
 * new) is at most pruneAt, else idle and oldest streams down to pruneTo. Streams in updates are kept.
 */
function dedupKeysToPruneOnPost(props, updates, nowS, pruneAt, pruneTo, maxDrop) {
  var merged = {};
  var count = 0;
  Object.keys(props).forEach(function (k) {
    if (k.indexOf(DEDUP_PROP_PREFIX) === 0) { merged[k] = props[k]; count++; }
  });
  Object.keys(updates).forEach(function (k) {
    if (!Object.prototype.hasOwnProperty.call(merged, k)) count++;
    merged[k] = updates[k];
  });
  if (count <= pruneAt) return [];
  return dedupKeysToPrune(merged, nowS, DEDUP_STREAM_MAX_AGE_S, pruneTo)
    .filter(function (k) { return !Object.prototype.hasOwnProperty.call(updates, k); })
    .sort(function (a, b) { return parseSeqState(merged[a]).u - parseSeqState(merged[b]).u; })
    .slice(0, maxDrop);
}

/**
 * Cache generation counter (latest, events), so two posts in the same millisecond still change it. If the cache lost the counter,
 * restart from the clock so old cached entries under small numbers are not reused.
 */
function nextGeneration(current, nowMs) {
  var n = Number(current);
  return String(current && isFinite(n) && n > 0 ? n + 1 : nowMs);
}

// ---------------------------------------------------------------------------
// Sheet rows
// ---------------------------------------------------------------------------

function telemetryToRow(t, receivedAt) {
  return sanitizeRow([
    t.ts, new Date(t.ts * 1000), t.device_id, t.boot_id, t.seq,
    t.utility.v, t.utility.i, t.utility.p,
    t.battery.v, t.battery.i, t.battery.p,
    t.load_p, t.active_source, t.load_level, t.soc_pct, t.energy_wh_remaining,
    t.runtime_min_est === null ? '' : t.runtime_min_est,
    t.alarms.utility_down, t.alarms.battery_low, t.alarms.battery_critical,
    t.rssi, t.uptime_s, receivedAt, t.schema_version
  ]);
}

function eventToRow(ev, receivedAt) {
  var s = ev.snapshot;
  return sanitizeRow([
    ev.ts, new Date(ev.ts * 1000), ev.device_id, ev.boot_id, ev.seq, ev.type, EVENT_SEVERITY[ev.type], ev.detail,
    s.utility_v, s.battery_v, s.battery_i, s.load_p, s.soc_pct, s.active_source,
    receivedAt, ev.schema_version
  ]);
}

function cellNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

function cellText(v) {
  if (v === null || v === undefined) return '';
  return unsanitizeCell(String(v));
}

function cellBool(v) {
  return v === true || v === 'TRUE' || v === 'true';
}

/** boot_id must stay 8 hex chars even if Sheets turned it into a number. */
function cellBootId(v) {
  if (typeof v === 'number' && Math.floor(v) === v && v >= 0) {
    var s = String(v);
    while (s.length < 8) s = '0' + s;
    return s;
  }
  return cellText(v);
}

function rowToTelemetry(row) {
  return {
    schema_version: cellNum(row[23]),
    ts: cellNum(row[0]),
    device_id: cellText(row[2]),
    boot_id: cellBootId(row[3]),
    seq: cellNum(row[4]),
    utility: { v: cellNum(row[5]), i: cellNum(row[6]), p: cellNum(row[7]) },
    battery: { v: cellNum(row[8]), i: cellNum(row[9]), p: cellNum(row[10]) },
    load_p: cellNum(row[11]),
    active_source: cellText(row[12]),
    load_level: cellNum(row[13]),
    soc_pct: cellNum(row[14]),
    energy_wh_remaining: cellNum(row[15]),
    runtime_min_est: cellNum(row[16]),
    alarms: {
      utility_down: cellBool(row[17]),
      battery_low: cellBool(row[18]),
      battery_critical: cellBool(row[19])
    },
    rssi: cellNum(row[20]),
    uptime_s: cellNum(row[21])
  };
}

function rowToStoredEvent(row) {
  return {
    schema_version: cellNum(row[15]),
    ts: cellNum(row[0]),
    device_id: cellText(row[2]),
    boot_id: cellBootId(row[3]),
    seq: cellNum(row[4]),
    type: cellText(row[5]),
    detail: cellText(row[7]),
    snapshot: {
      utility_v: cellNum(row[8]),
      battery_v: cellNum(row[9]),
      battery_i: cellNum(row[10]),
      load_p: cellNum(row[11]),
      soc_pct: cellNum(row[12]),
      active_source: cellText(row[13])
    },
    severity: cellText(row[6]),
    received_at: cellNum(row[14])
  };
}

function pointTo1mRow(point, deviceId) {
  return sanitizeRow([
    point.ts, new Date(point.ts * 1000), deviceId, point.n,
    point.utility.v, point.utility.i, point.utility.p,
    point.battery.v, point.battery.i, point.battery.p,
    point.load_p, point.active_source, point.load_level, point.soc_pct, point.energy_wh_remaining,
    point.runtime_min_est === null ? '' : point.runtime_min_est,
    point.alarms.utility_down, point.alarms.battery_low, point.alarms.battery_critical,
    point.rssi
  ]);
}

function row1mToPoint(row) {
  return {
    ts: cellNum(row[0]),
    n: cellNum(row[3]),
    utility: { v: cellNum(row[4]), i: cellNum(row[5]), p: cellNum(row[6]) },
    battery: { v: cellNum(row[7]), i: cellNum(row[8]), p: cellNum(row[9]) },
    load_p: cellNum(row[10]),
    soc_pct: cellNum(row[13]),
    energy_wh_remaining: cellNum(row[14]),
    runtime_min_est: cellNum(row[15]),
    active_source: cellText(row[11]),
    load_level: cellNum(row[12]),
    alarms: {
      utility_down: cellBool(row[16]),
      battery_low: cellBool(row[17]),
      battery_critical: cellBool(row[18])
    },
    rssi: cellNum(row[19])
  };
}

/** Picks the row with the largest ts (ties: the later row). deviceId null matches any device. */
function pickLatestRow(rows, deviceId) {
  var best = null;
  for (var i = 0; i < rows.length; i++) {
    var ts = cellNum(rows[i][0]);
    if (ts === null) continue;
    if (deviceId && cellText(rows[i][2]) !== deviceId) continue;
    if (!best || ts >= cellNum(best[0])) best = rows[i];
  }
  return best;
}

// ---------------------------------------------------------------------------
// Aggregation and downsampling
// ---------------------------------------------------------------------------

function telemetryToPoint(t) {
  return {
    ts: t.ts,
    n: 1,
    utility: { v: t.utility.v, i: t.utility.i, p: t.utility.p },
    battery: { v: t.battery.v, i: t.battery.i, p: t.battery.p },
    load_p: t.load_p,
    soc_pct: t.soc_pct,
    energy_wh_remaining: t.energy_wh_remaining,
    runtime_min_est: t.runtime_min_est,
    active_source: t.active_source,
    load_level: t.load_level,
    alarms: {
      utility_down: t.alarms.utility_down,
      battery_low: t.alarms.battery_low,
      battery_critical: t.alarms.battery_critical
    },
    rssi: t.rssi
  };
}

var MEAN_FIELDS = [
  ['utility', 'v'], ['utility', 'i'], ['utility', 'p'],
  ['battery', 'v'], ['battery', 'i'], ['battery', 'p'],
  ['load_p'], ['soc_pct'], ['energy_wh_remaining'], ['rssi']
];

function getPath(o, path) { return path.length === 1 ? o[path[0]] : o[path[0]][path[1]]; }

/**
 * Aggregates points (raw readings as n = 1, or 1m buckets with their n) into buckets of bucketS.
 * Means are weighted by n. Output is sorted by ts and not rounded (see roundPoint).
 */
function aggregatePoints(points, bucketS) {
  var accs = {};
  var order = [];
  for (var i = 0; i < points.length; i++) {
    var p = points[i];
    var w = p.n || 1;
    var b = Math.floor(p.ts / bucketS) * bucketS;
    var a = accs[b];
    if (!a) {
      a = accs[b] = {
        ts: b, n: 0, sums: new Array(MEAN_FIELDS.length).fill(0), rtSum: 0, rtW: 0,
        lastTs: -Infinity, source: null, level: 0, ud: false, bl: false, bc: false
      };
      order.push(b);
    }
    a.n += w;
    for (var f = 0; f < MEAN_FIELDS.length; f++) a.sums[f] += getPath(p, MEAN_FIELDS[f]) * w;
    if (p.runtime_min_est !== null && p.runtime_min_est !== undefined) {
      a.rtSum += p.runtime_min_est * w;
      a.rtW += w;
    }
    if (p.ts >= a.lastTs) { a.lastTs = p.ts; a.source = p.active_source; }
    if (p.load_level > a.level) a.level = p.load_level;
    a.ud = a.ud || p.alarms.utility_down;
    a.bl = a.bl || p.alarms.battery_low;
    a.bc = a.bc || p.alarms.battery_critical;
  }
  order.sort(function (x, y) { return x - y; });
  return order.map(function (b) {
    var a = accs[b];
    var m = a.sums.map(function (s) { return s / a.n; });
    return {
      ts: a.ts,
      n: a.n,
      utility: { v: m[0], i: m[1], p: m[2] },
      battery: { v: m[3], i: m[4], p: m[5] },
      load_p: m[6],
      soc_pct: m[7],
      energy_wh_remaining: m[8],
      runtime_min_est: a.rtW > 0 ? a.rtSum / a.rtW : null,
      active_source: a.source,
      load_level: a.level,
      alarms: { utility_down: a.ud, battery_low: a.bl, battery_critical: a.bc },
      rssi: m[9]
    };
  });
}

function roundTo(x, decimals) {
  if (x === null || x === undefined) return null;
  var f = Math.pow(10, decimals);
  return Math.round(x * f) / f + 0; // + 0 turns -0 into 0
}

/** Output rounding: V and A 3 decimals, W and Wh 2, SOC and runtime 1, rssi integer. */
function roundPoint(p) {
  return {
    ts: p.ts,
    n: p.n,
    utility: { v: roundTo(p.utility.v, 3), i: roundTo(p.utility.i, 3), p: roundTo(p.utility.p, 2) },
    battery: { v: roundTo(p.battery.v, 3), i: roundTo(p.battery.i, 3), p: roundTo(p.battery.p, 2) },
    load_p: roundTo(p.load_p, 2),
    soc_pct: roundTo(p.soc_pct, 1),
    energy_wh_remaining: roundTo(p.energy_wh_remaining, 2),
    runtime_min_est: roundTo(p.runtime_min_est, 1),
    active_source: p.active_source,
    load_level: p.load_level,
    alarms: {
      utility_down: p.alarms.utility_down,
      battery_low: p.alarms.battery_low,
      battery_critical: p.alarms.battery_critical
    },
    rssi: Math.round(p.rssi) + 0
  };
}

/**
 * Builds bucketed points for one device.
 * minutePoints: rows from readings_1m (bucket_ts < watermark), rawReadings: telemetry with ts >= watermark.
 */
function buildBucketPoints(minutePoints, rawReadings, bucketS) {
  var tail = aggregatePoints(rawReadings.map(telemetryToPoint), 60);
  return aggregatePoints(minutePoints.concat(tail), bucketS).map(roundPoint);
}

/** Raw points, sorted by ts (stable for equal ts). */
function buildRawPoints(readings) {
  var pts = readings.map(telemetryToPoint);
  return pts.map(function (p, i) { return { p: p, i: i }; })
    .sort(function (a, b) { return a.p.ts - b.p.ts || a.i - b.i; })
    .map(function (x) { return x.p; });
}

/** readings_1m rows for [fromTs, toTs), all devices, sorted by bucket_ts then device_id. */
function buildMinuteRows(readings, fromTs, toTs) {
  var byDevice = {};
  readings.forEach(function (t) {
    if (t.ts < fromTs || t.ts >= toTs) return;
    (byDevice[t.device_id] = byDevice[t.device_id] || []).push(telemetryToPoint(t));
  });
  var rows = [];
  Object.keys(byDevice).forEach(function (dev) {
    aggregatePoints(byDevice[dev], 60).forEach(function (p) {
      rows.push({ ts: p.ts, dev: dev, row: pointTo1mRow(roundPoint(p), dev) });
    });
  });
  rows.sort(function (a, b) { return a.ts - b.ts || (a.dev < b.dev ? -1 : a.dev > b.dev ? 1 : 0); });
  return rows.map(function (r) { return r.row; });
}

/** Next aggregation window [from, to) or null. Only minutes that ended AGG_SETTLE_S ago are eligible. */
function aggregationWindow(watermark, nowS, maxMinutes) {
  var end = Math.floor((nowS - AGG_SETTLE_S) / 60) * 60;
  var to = Math.min(end, watermark + maxMinutes * 60);
  return to > watermark ? { from: watermark, to: to } : null;
}

function resolveDownsample(requested, fromTs, toTs) {
  if (requested !== 'auto') return requested;
  var span = toTs - fromTs;
  if (span <= 2 * 3600) return 'raw';
  if (span <= 2 * 86400) return '1m';
  if (span <= 14 * 86400) return '15m';
  return '1h';
}

/** Bucket count of an aligned range (ceil keeps it safe for unaligned input). */
function bucketCount(fromTs, toTs, bucketS) {
  return Math.ceil((toTs - fromTs) / bucketS);
}

// ---------------------------------------------------------------------------
// Row scanning helpers (pure; Code.gs feeds them sheet values)
// ---------------------------------------------------------------------------

/** 0-based indices of rows with ts in [fromTs, toTs) and matching device (null = any). */
function matchingRowIndices(tsCol, devCol, fromTs, toTs, deviceId) {
  var out = [];
  for (var i = 0; i < tsCol.length; i++) {
    var ts = cellNum(tsCol[i][0]);
    if (ts === null || ts < fromTs || ts >= toTs) continue;
    if (deviceId && devCol && cellText(devCol[i][0]) !== deviceId) continue;
    out.push(i);
  }
  return out;
}

/** Groups sorted indices into runs [{ start, length }]. */
function indexRuns(indices) {
  var runs = [];
  for (var i = 0; i < indices.length; i++) {
    var last = runs[runs.length - 1];
    if (last && indices[i] === last.start + last.length) last.length++;
    else runs.push({ start: indices[i], length: 1 });
  }
  return runs;
}

/** Number of leading rows with ts < cutoff (rows are appended roughly in ts order). */
function countLeadingBelow(tsCol, cutoff) {
  var i = 0;
  while (i < tsCol.length) {
    var ts = cellNum(tsCol[i][0]);
    if (ts === null || ts >= cutoff) break;
    i++;
  }
  return i;
}

/** First index in [0, n) with getAt(i) >= target, or n. getAt must be non-decreasing. */
function lowerBound(n, getAt, target) {
  var lo = 0;
  var hi = n;
  while (lo < hi) {
    var mid = (lo + hi) >> 1;
    if (getAt(mid) < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function minTs(tsCol) {
  var m = null;
  for (var i = 0; i < tsCol.length; i++) {
    var ts = cellNum(tsCol[i][0]);
    if (ts !== null && (m === null || ts < m)) m = ts;
  }
  return m;
}

// ---------------------------------------------------------------------------
// doGet parameters
// ---------------------------------------------------------------------------

function isAbsent(v) { return v === undefined || v === null || v === ''; }

/** Returns { value } (value undefined when absent) or { error }. */
function parseIntParam(params, name) {
  var raw = params[name];
  if (isAbsent(raw)) return { value: undefined };
  if (!/^-?\d{1,12}$/.test(String(raw))) return { error: name + ' harus integer epoch detik' };
  return { value: parseInt(raw, 10) };
}

function parseDeviceParam(params) {
  var raw = params.device_id;
  if (isAbsent(raw)) return { value: null };
  if (!DEVICE_ID_PATTERN.test(String(raw))) return { error: 'device_id tidak sesuai pola' };
  return { value: String(raw) };
}

/** from/to/downsample for range and export_csv kind=readings. */
function parseRangeParams(params, nowS, defaultSpanS) {
  var to = parseIntParam(params, 'to');
  if (to.error) return { error: to.error };
  var from = parseIntParam(params, 'from');
  if (from.error) return { error: from.error };
  var toTs = to.value === undefined ? nowS : to.value;
  var fromTs = from.value === undefined ? toTs - defaultSpanS : from.value;
  if (fromTs >= toTs) return { error: 'from harus lebih kecil dari to' };
  var ds = isAbsent(params.downsample) ? 'auto' : String(params.downsample);
  if (DOWNSAMPLE_VALUES.indexOf(ds) < 0) {
    return { error: 'downsample harus salah satu dari ' + DOWNSAMPLE_VALUES.join(', ') };
  }
  // Resolution is chosen from the requested span, then bucketed ranges widen to whole buckets.
  var resolved = resolveDownsample(ds, fromTs, toTs);
  var bucketS = DOWNSAMPLE_BUCKET_S[resolved];
  var aligned = alignRange(fromTs, toTs, bucketS);
  return {
    from: aligned.from,
    to: aligned.to,
    downsample: resolved,
    bucket_s: bucketS,
    requested_from: fromTs,
    requested_to: toTs
  };
}

/** Same as alignRange in schema/index.js: bucketed ranges widen outward on the UTC grid, raw unchanged. */
function alignRange(fromTs, toTs, bucketS) {
  if (!bucketS) return { from: fromTs, to: toTs };
  return { from: Math.floor(fromTs / bucketS) * bucketS, to: Math.ceil(toTs / bucketS) * bucketS };
}

/** Oldest data kept for a resolution, floored to the minute. */
function availableFrom(nowS, retentionDays) {
  return Math.floor((nowS - retentionDays * 86400) / 60) * 60;
}

/** Returns { value: string[] | null } or { error }. */
function parseTypesParam(params) {
  if (isAbsent(params.type)) return { value: null };
  var list = String(params.type).split(',').map(function (s) { return s.trim(); })
    .filter(function (s) { return s.length > 0; });
  for (var i = 0; i < list.length; i++) {
    if (EVENT_TYPES.indexOf(list[i]) < 0) return { error: 'type tidak dikenal: ' + list[i] };
  }
  return { value: list.length ? list : null };
}

function parseEventsParams(params) {
  var from = parseIntParam(params, 'from');
  if (from.error) return { error: from.error };
  var to = parseIntParam(params, 'to');
  if (to.error) return { error: to.error };
  if (from.value !== undefined && to.value !== undefined && from.value >= to.value) {
    return { error: 'from harus lebih kecil dari to' };
  }
  var types = parseTypesParam(params);
  if (types.error) return { error: types.error };
  var limit = DEFAULT_EVENTS_LIMIT;
  if (!isAbsent(params.limit)) {
    if (!/^\d{1,4}$/.test(String(params.limit))) return { error: 'limit harus integer 1 sampai 500' };
    limit = parseInt(params.limit, 10);
    if (limit < 1 || limit > MAX_EVENTS_LIMIT) return { error: 'limit harus integer 1 sampai 500' };
  }
  return {
    from: from.value === undefined ? null : from.value,
    to: to.value === undefined ? null : to.value,
    types: types.value,
    limit: limit
  };
}

function parseExportKind(params) {
  var kind = isAbsent(params.kind) ? 'readings' : String(params.kind);
  if (kind !== 'readings' && kind !== 'events') return { error: 'kind harus readings atau events' };
  return { value: kind };
}

// ---------------------------------------------------------------------------
// Events query
// ---------------------------------------------------------------------------

/** Filters stored events. Sort: ts desc, seq desc. opts: from, to, types, deviceId (null = all). */
function filterEvents(events, opts) {
  return events.filter(function (ev) {
    if (opts.from !== null && opts.from !== undefined && ev.ts < opts.from) return false;
    if (opts.to !== null && opts.to !== undefined && ev.ts >= opts.to) return false;
    if (opts.types && opts.types.indexOf(ev.type) < 0) return false;
    if (opts.deviceId && ev.device_id !== opts.deviceId) return false;
    return true;
  }).sort(function (a, b) { return b.ts - a.ts || b.seq - a.seq; });
}

function pageEvents(sortedDesc, limit) {
  return { events: sortedDesc.slice(0, limit), has_more: sortedDesc.length > limit };
}

// ---------------------------------------------------------------------------
// Time formatting and CSV
// ---------------------------------------------------------------------------

function pad2(n) { return n < 10 ? '0' + n : String(n); }

function dateParts(ts, offsetS) {
  var d = new Date((ts + offsetS) * 1000);
  return {
    y: d.getUTCFullYear(), mo: pad2(d.getUTCMonth() + 1), d: pad2(d.getUTCDate()),
    h: pad2(d.getUTCHours()), mi: pad2(d.getUTCMinutes()), s: pad2(d.getUTCSeconds())
  };
}

function formatUtcIso(ts) {
  var p = dateParts(ts, 0);
  return p.y + '-' + p.mo + '-' + p.d + 'T' + p.h + ':' + p.mi + ':' + p.s + 'Z';
}

/** Asia/Jakarta is fixed UTC+7 (no DST). */
function formatWib(ts) {
  var p = dateParts(ts, 7 * 3600);
  return p.y + '-' + p.mo + '-' + p.d + ' ' + p.h + ':' + p.mi + ':' + p.s;
}

function formatCompactUtc(ts) {
  var p = dateParts(ts, 0);
  return '' + p.y + p.mo + p.d + 'T' + p.h + p.mi + 'Z';
}

function monthKeyUtc(ts) {
  var p = dateParts(ts, 0);
  return p.y + '_' + p.mo;
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  var s = sanitizeCell(String(v));
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** RFC 4180 CSV, CRLF after every line including the last. */
function buildCsv(header, rows) {
  var lines = [header.map(csvCell).join(',')];
  for (var i = 0; i < rows.length; i++) lines.push(rows[i].map(csvCell).join(','));
  return lines.join('\r\n') + '\r\n';
}

function pointToCsvRow(p, deviceId) {
  return [
    p.ts, formatUtcIso(p.ts), formatWib(p.ts), deviceId, p.n,
    p.utility.v, p.utility.i, p.utility.p, p.battery.v, p.battery.i, p.battery.p,
    p.load_p, p.active_source, p.load_level, p.soc_pct, p.energy_wh_remaining, p.runtime_min_est,
    p.alarms.utility_down, p.alarms.battery_low, p.alarms.battery_critical, p.rssi
  ];
}

function eventToCsvRow(ev) {
  var s = ev.snapshot;
  return [
    ev.ts, formatUtcIso(ev.ts), formatWib(ev.ts), ev.device_id, ev.boot_id, ev.seq, ev.type, ev.severity,
    ev.detail, s.utility_v, s.battery_v, s.battery_i, s.load_p, s.soc_pct, s.active_source
  ];
}

function csvFilename(kind, deviceId, fromTs, toTs) {
  return 'energy-' + kind + '-' + (deviceId || 'all') + '-' + formatCompactUtc(fromTs) + '-' +
    formatCompactUtc(toTs) + '.csv';
}

// ---------------------------------------------------------------------------
// Cache helpers (pure parts)
// ---------------------------------------------------------------------------

/** Canonical cache key from action and the params that affect the response (never the token). */
function cacheKeyFor(action, parts) {
  return 'v1|' + action + '|' + parts.map(function (p) { return isAbsent(p) ? '' : String(p); }).join('|');
}

function splitString(s, size) {
  var out = [];
  for (var i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out.length ? out : [''];
}

// ---------------------------------------------------------------------------
// doPost planning (pure): validation, dedup and rows, given the current dedup properties
// ---------------------------------------------------------------------------

function emptyCounts() {
  return { received: 0, accepted: 0, duplicate: 0, rejected: 0 };
}

/**
 * props: script properties map (dedup state is read from keys with DEDUP_PROP_PREFIX).
 * Returns { result, readingRows, eventRows, dedupUpdates }.
 */
function planPost(body, nowS, props) {
  var result = { readings: emptyCounts(), events: emptyCounts(), rejected_items: [] };
  var streams = {};
  var changed = {};

  function stream(key) {
    if (!Object.prototype.hasOwnProperty.call(streams, key)) streams[key] = parseSeqState(props[key]);
    return streams[key];
  }

  function processList(items, itemKind, kind, counts, toRow) {
    var rows = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      counts.received++;
      var v = validateItem(kind, item, nowS);
      if (!v.ok) {
        counts.rejected++;
        if (result.rejected_items.length < MAX_REJECTED_ITEMS) {
          result.rejected_items.push({ kind: itemKind, index: i, code: v.code, message: v.message });
        }
        continue;
      }
      var key = dedupPropKey(kind, item.device_id, item.boot_id);
      var st = stream(key);
      if (seqSetHas(st.r, item.seq)) {
        counts.duplicate++;
        continue;
      }
      st.r = seqSetAdd(st.r, item.seq);
      st.u = nowS;
      changed[key] = true;
      rows.push(toRow(item, nowS));
      counts.accepted++;
    }
    return rows;
  }

  var readingRows = processList(body.readings, 'reading', 'telemetry', result.readings, telemetryToRow);
  var eventRows = processList(body.events, 'event', 'event', result.events, eventToRow);

  var dedupUpdates = {};
  Object.keys(changed).forEach(function (key) {
    var st = streams[key];
    dedupUpdates[key] = JSON.stringify({ u: st.u, r: seqSetTrim(st.r, DEDUP_MAX_RANGES) });
  });
  return { result: result, readingRows: readingRows, eventRows: eventRows, dedupUpdates: dedupUpdates };
}
