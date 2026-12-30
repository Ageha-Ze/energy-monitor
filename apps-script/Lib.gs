// Logika murni untuk kontrak v2 panel datacenter. Tidak memakai layanan Apps Script, diuji di Node lewat vm.
// Bagian "Salinan contract-core" disalin dari schema/contract-core.js; tes paritas menjaga keduanya tetap sama.
// Hanya var dan function di tingkat atas (Apps Script memuat semua .gs ke satu ruang global).

// ---------- Salinan contract-core: konstanta ----------

var SCHEMA_VERSION = 2;
var FAN_ON_C = 36;
var FAN_OFF_C = 35;
// Alarm "rack panas" mengikuti kipas: aktif saat kipas efektif menyala atau suhu >= 36,
// hilang saat kipas mati dan suhu < 35 (keputusan Mas Girham 2026-12-25).
var HOT_ON_C = 36;
var HOT_OFF_C = 35;
// Tegangan PLN (pm_v) di bawah ini dianggap padam.
var PLN_MIN_V = 50;
// Jumlah reading berurutan di bawah PLN_MIN_V sebelum PLN dilaporkan padam (sekitar 35 detik pada interval 7 detik).
var PLN_DOWN_READINGS = 5;
// Suhu di bawah ini (atau null) berarti sensor tidak terbaca, bukan rack dingin.
var SENSOR_MIN_C = 10;
var TS_MAX_FUTURE_S = 60;
var POST_MAX_PAST_S = 7 * 24 * 3600;
var MAX_POST_ITEMS = 200;
var MAX_PAYLOAD_BYTES = 4096;
var MAX_POST_BODY_BYTES = 1048576;
var FROZEN_MIN_SPAN_S = 120;
var WIB_OFFSET_S = 7 * 3600;
var DOWNSAMPLE_VALUES = ['auto', 'raw', '1m', '5m', '15m', '1h'];
var DOWNSAMPLE_BUCKET_S = { raw: 0, '1m': 60, '5m': 300, '15m': 900, '1h': 3600 };
var MAX_RANGE_S = 90 * 24 * 3600;
var MAX_RANGE_ROWS = 20000;
var DEFAULT_EVENT_LIMIT = 200;
var MAX_EVENT_LIMIT = 500;
var EVENT_TYPES = [
  'mcb_trip', 'mcb_restored', 'fan_on', 'fan_off', 'fan_blocked', 'fan_blocked_cleared',
  'room_hot', 'room_hot_cleared', 'pzem_alarm', 'pzem_alarm_cleared',
  'pln_down', 'pln_restored', 'sensor_fault', 'sensor_restored'
];
var EVENT_SEVERITY = {
  mcb_trip: 'critical', mcb_restored: 'info', fan_on: 'info', fan_off: 'info',
  fan_blocked: 'critical', fan_blocked_cleared: 'info', room_hot: 'warning', room_hot_cleared: 'info',
  pzem_alarm: 'warning', pzem_alarm_cleared: 'info',
  pln_down: 'critical', pln_restored: 'info', sensor_fault: 'warning', sensor_restored: 'info'
};
var READING_COLUMNS = [
  'ts', 'ts_wib', 'v', 'i', 'p', 'e_wh', 'f', 'pf', 'pzem_alarm',
  't1', 'h1', 't2', 'h2', 't3', 'h3', 'k1', 'k2', 'k3', 'mcb', 'fan1', 'fan2', 'fan3', 'extra', 'received_at', 'pm_v', 'pm_i', 'pm_f'
];
var READING_1M_COLUMNS = [
  'ts', 'ts_wib', 'count', 'v_avg', 'i_avg', 'p_avg', 'e_wh_last', 'f_avg', 'pf_avg', 'pzem_alarm_max',
  't1_avg', 't1_min', 't1_max', 'h1_avg', 't2_avg', 't2_min', 't2_max', 'h2_avg', 't3_avg', 't3_min', 't3_max', 'h3_avg',
  'k1_last', 'k2_last', 'k3_last', 'mcb_last', 'mcb_min', 'fan1_last', 'fan2_last', 'fan3_last',
  'pm_v_avg', 'pm_i_avg', 'pm_f_avg'
];
var EVENT_COLUMNS = ['ts', 'ts_wib', 'type', 'room', 'severity', 'detail', 'received_at'];
var SHEET_NAMES = { readings: 'readings', readings_1m: 'readings_1m', events: 'events' };
var API_ERROR_RETRYABLE = {
  UNAUTHORIZED: false, BAD_REQUEST: false, PAYLOAD_TOO_LARGE: false, INVALID_ACTION: false,
  INVALID_PARAM: false, RANGE_TOO_LARGE: false, LOCK_TIMEOUT: true, INTERNAL: true
};

// ---------- Salinan contract-core: waktu WIB ----------

var WIB_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/;

function pad_(n, w) { return String(n).padStart(w || 2, '0'); }

function parseWibTimestamp(text) {
  if (typeof text !== 'string') return null;
  var m = WIB_RE.exec(text);
  if (!m) return null;
  var p = m.slice(1).map(Number);
  var ms = Date.UTC(p[0], p[1] - 1, p[2], p[3], p[4], p[5]);
  var chk = new Date(ms);
  if (chk.getUTCFullYear() !== p[0] || chk.getUTCMonth() !== p[1] - 1 || chk.getUTCDate() !== p[2]) return null;
  return ms / 1000 - WIB_OFFSET_S;
}

function formatWib(epochS) {
  var dt = new Date((epochS + WIB_OFFSET_S) * 1000);
  return pad_(dt.getUTCFullYear(), 4) + '-' + pad_(dt.getUTCMonth() + 1) + '-' + pad_(dt.getUTCDate()) + ' ' +
    pad_(dt.getUTCHours()) + ':' + pad_(dt.getUTCMinutes()) + ':' + pad_(dt.getUTCSeconds());
}

function checkTsWindow(ts, nowS, opts) {
  var maxPastS = opts && opts.maxPastS !== undefined ? opts.maxPastS : POST_MAX_PAST_S;
  var maxFutureS = opts && opts.maxFutureS !== undefined ? opts.maxFutureS : TS_MAX_FUTURE_S;
  if (ts > nowS + maxFutureS) return { code: 'TS_IN_FUTURE', message: 'timestamp lebih dari ' + maxFutureS + ' detik di depan' };
  if (ts < nowS - maxPastS) return { code: 'TS_TOO_OLD', message: 'timestamp lebih dari ' + maxPastS + ' detik di belakang' };
  return null;
}

// ---------- Salinan contract-core: normalisasi ----------

var PZEM_RANGES = {
  v: [0, 300], i: [0, 100], p: [0, 25000], e_wh: [0, Infinity], e_kwh: [0, Infinity], f: [0, 70], pf: [0, 1]
};
var KNOWN_TOP = ['timestamp', 'pzem', 'md02', 'control', 'mcbClosedStatus', 'pm'];
var PM_KEYS = ['v', 'i', 'f'];

function isObj_(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function has_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

function effectiveFan(k, mcb) { return k === 1 && mcb === 1 ? 1 : 0; }
function dedupKey(reading) { return reading.ts_wib; }

function numOrNull_(obj, key, range, path, errors) {
  var lo = range[0], hi = range[1];
  if (!has_(obj, key)) { errors.push({ path: path + '/' + key, message: 'wajib ada' }); return null; }
  var x = obj[key];
  if (x === null) return null;
  if (typeof x !== 'number' || !isFinite(x)) { errors.push({ path: path + '/' + key, message: 'harus angka atau null' }); return null; }
  if (x < lo || x > hi) errors.push({ path: path + '/' + key, message: 'di luar rentang ' + lo + '..' + hi });
  return x;
}

/** Kunci tak dikenal di objek bersarang tidak membuat payload invalid: salin ke target[name] agar tersimpan di extra. */
function keepUnknown_(obj, known, target, name) {
  var rest = Object.keys(obj).filter(function (k) { return known.indexOf(k) < 0; });
  if (!rest.length) return;
  var out = Object.assign({}, target[name]);
  rest.forEach(function (k) { out[k] = obj[k]; });
  target[name] = out;
}

function normalizeGatewayPayload(raw, opts) {
  opts = opts || {};
  var checkTs = opts.checkTs === undefined ? true : opts.checkTs;
  var errors = [];
  if (!isObj_(raw)) return { ok: false, code: 'SCHEMA_INVALID', errors: [{ path: '', message: 'payload harus objek' }] };

  var ts = null;
  if (typeof raw.timestamp !== 'string') errors.push({ path: '/timestamp', message: 'wajib, string' });
  else {
    ts = parseWibTimestamp(raw.timestamp);
    if (ts === null) errors.push({ path: '/timestamp', message: 'format harus YYYY-MM-DD HH:mm:ss dan tanggal valid' });
  }

  var nested = {};
  var pz = {};
  if (!isObj_(raw.pzem)) errors.push({ path: '/pzem', message: 'wajib, objek' });
  else {
    keepUnknown_(raw.pzem, Object.keys(PZEM_RANGES).concat('alarm'), nested, 'pzem');
    // kunci yang tidak dikirim = null
    Object.keys(PZEM_RANGES).forEach(function (k) {
      pz[k] = has_(raw.pzem, k) ? numOrNull_(raw.pzem, k, PZEM_RANGES[k], '/pzem', errors) : null;
    });
    if (has_(raw.pzem, 'alarm') && [0, 1, null].indexOf(raw.pzem.alarm) < 0) errors.push({ path: '/pzem/alarm', message: 'harus 0, 1, atau null' });
    pz.alarm = raw.pzem.alarm === undefined ? null : raw.pzem.alarm;
  }

  var pm = { v: null, i: null, f: null };
  if (has_(raw, 'pm')) {
    if (!isObj_(raw.pm)) errors.push({ path: '/pm', message: 'harus objek' });
    else {
      keepUnknown_(raw.pm, PM_KEYS, nested, 'pm');
      PM_KEYS.forEach(function (k) { pm[k] = has_(raw.pm, k) ? numOrNull_(raw.pm, k, PZEM_RANGES[k], '/pm', errors) : null; });
    }
  }

  var md = { 1: {}, 2: {}, 3: {} };
  if (!isObj_(raw.md02)) errors.push({ path: '/md02', message: 'wajib, objek' });
  else {
    keepUnknown_(raw.md02, ['1', '2', '3'], nested, 'md02');
    ['1', '2', '3'].forEach(function (n) {
      var p = '/md02/' + n;
      if (!has_(raw.md02, n) || !isObj_(raw.md02[n])) { errors.push({ path: p, message: 'wajib, objek' }); return; }
      var unknown = {};
      keepUnknown_(raw.md02[n], ['temperature', 'humidity'], unknown, n);
      if (unknown[n]) nested.md02 = Object.assign({}, nested.md02, unknown);
      md[n].t = numOrNull_(raw.md02[n], 'temperature', [-20, 100], p, errors);
      md[n].h = numOrNull_(raw.md02[n], 'humidity', [0, 100], p, errors);
    });
  }

  var k = {};
  if (!isObj_(raw.control)) errors.push({ path: '/control', message: 'wajib, objek' });
  else {
    keepUnknown_(raw.control, ['k1', 'k2', 'k3', 'k4'], nested, 'control');
    ['k1', 'k2', 'k3'].forEach(function (key) {
      if (!has_(raw.control, key)) errors.push({ path: '/control/' + key, message: 'wajib ada' });
      else if (raw.control[key] !== 0 && raw.control[key] !== 1) errors.push({ path: '/control/' + key, message: 'harus 0 atau 1' });
      k[key] = raw.control[key];
    });
    if (has_(raw.control, 'k4') && raw.control.k4 !== 0 && raw.control.k4 !== 1) errors.push({ path: '/control/k4', message: 'harus 0 atau 1' });
  }

  var mcb = null;
  var m = raw.mcbClosedStatus;
  if (m === 1 || m === true) mcb = 1;
  else if (m === 0 || m === false) mcb = 0;
  else errors.push({ path: '/mcbClosedStatus', message: 'harus 0, 1, true, atau false' });

  if (errors.length) return { ok: false, code: 'SCHEMA_INVALID', errors: errors };

  if (checkTs) {
    var now = opts.nowS === undefined || opts.nowS === null ? Math.floor(Date.now() / 1000) : opts.nowS;
    var w = checkTsWindow(ts, now);
    if (w) return { ok: false, code: w.code, errors: [{ path: '/timestamp', message: w.message }] };
  }

  var extras = Object.assign({}, nested);
  Object.keys(raw).forEach(function (key) {
    if (KNOWN_TOP.indexOf(key) < 0) extras[key] = raw[key];
  });
  var extraText = Object.keys(extras).length ? JSON.stringify(extras) : null;

  return {
    ok: true,
    reading: {
      ts: ts, ts_wib: raw.timestamp,
      v: pz.v, i: pz.i, p: pz.p, e_wh: pz.e_wh, f: pz.f, pf: pz.pf, pzem_alarm: pz.alarm,
      t1: md[1].t, h1: md[1].h, t2: md[2].t, h2: md[2].h, t3: md[3].t, h3: md[3].h,
      k1: k.k1, k2: k.k2, k3: k.k3, mcb: mcb,
      fan1: effectiveFan(k.k1, mcb), fan2: effectiveFan(k.k2, mcb), fan3: effectiveFan(k.k3, mcb),
      // melebihi batas reading.schema: dibuang, pengukuran tetap diterima
      extra: extraText && extraText.length <= MAX_PAYLOAD_BYTES ? extraText : null,
      pm_v: pm.v, pm_i: pm.i, pm_f: pm.f
    }
  };
}

function utf8ByteLength(s) {
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

function normalizeGatewayRaw(raw, opts) {
  if (utf8ByteLength(raw) > MAX_PAYLOAD_BYTES) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', errors: [{ path: '', message: 'payload melebihi ' + MAX_PAYLOAD_BYTES + ' byte' }] };
  }
  var obj;
  try { obj = JSON.parse(raw); } catch (e) {
    return { ok: false, code: 'INVALID_JSON', errors: [{ path: '', message: String(e.message) }] };
  }
  return normalizeGatewayPayload(obj, opts);
}

function normalizePostBody(body, opts) {
  var items = Array.isArray(body) ? body : [body];
  if (Array.isArray(body) && (body.length < 1 || body.length > MAX_POST_ITEMS)) {
    return { ok: false, code: 'SCHEMA_INVALID', errors: [{ path: '', message: 'array harus 1 sampai ' + MAX_POST_ITEMS + ' item' }] };
  }
  if (!Array.isArray(body) && !isObj_(body)) {
    return { ok: false, code: 'SCHEMA_INVALID', errors: [{ path: '', message: 'body harus objek atau array objek' }] };
  }
  return { ok: true, results: items.map(function (it) { return normalizeGatewayPayload(it, opts); }) };
}

// ---------- Salinan contract-core: data beku dan event ----------

var MEASURE_KEYS = ['v', 'i', 'p', 'e_wh', 'f', 'pf', 't1', 'h1', 't2', 'h2', 't3', 'h3', 'pm_v', 'pm_i'];
function isPresent_(x) { return x !== null && x !== undefined; }

function isFrozen(readings, minSpanS) {
  if (minSpanS === undefined) minSpanS = FROZEN_MIN_SPAN_S;
  if (!Array.isArray(readings) || readings.length < 2) return false;
  var lo = Infinity, hi = -Infinity;
  readings.forEach(function (r) { lo = Math.min(lo, r.ts); hi = Math.max(hi, r.ts); });
  if (hi - lo < minSpanS) return false;
  var seen = false;
  var same = MEASURE_KEYS.every(function (key) {
    var values = readings.map(function (r) { return r[key]; }).filter(isPresent_);
    if (values.length) seen = true;
    return values.every(function (x) { return x === values[0]; });
  });
  return same && seen;
}

function mkEvent_(curr, type, room, detail) {
  return { ts: curr.ts, ts_wib: curr.ts_wib, type: type, room: room, severity: EVENT_SEVERITY[type], detail: detail };
}

function isSensorBad(t) { return t === null || t === undefined || t < SENSOR_MIN_C; }

function hotTrigger_(r, n) {
  return effectiveFan(r['k' + n], r.mcb) === 1 || (r['t' + n] !== null && r['t' + n] >= HOT_ON_C);
}

function initialEventState(reading) {
  return {
    hot: [1, 2, 3].map(function (n) { return hotTrigger_(reading, n); })
  };
}

function deriveEvents(prev, curr, state) {
  var out = [];
  var plnKnown = function (r) { return !!r && typeof r.pm_v === 'number'; };
  // Beberapa reading berurutan: kabel power meter yang longgar dan gateway yang baru menyala memberi 0 V sesaat.
  var plnLow = function (r) { return plnKnown(r) && r.pm_v < PLN_MIN_V; };
  var plnBefore = !!state && state.pln_down === true;
  var lowBefore = state ? state.pln_low || 0 : plnLow(prev) ? 1 : 0;
  var lowCount = !plnKnown(curr) ? lowBefore : plnLow(curr) ? lowBefore + 1 : 0;
  var plnAfter = plnKnown(curr) ? plnLow(curr) && (plnBefore || lowCount >= PLN_DOWN_READINGS) : plnBefore;
  if (plnAfter && !plnBefore) out.push(mkEvent_(curr, 'pln_down', null, 'PLN padam, tegangan Panel LVMDP ' + curr.pm_v + ' V'));
  if (!plnAfter && plnBefore) out.push(mkEvent_(curr, 'pln_restored', null, 'PLN kembali, tegangan Panel LVMDP ' + curr.pm_v + ' V'));

  if (curr.mcb === 0 && (!prev || prev.mcb !== 0)) out.push(mkEvent_(curr, 'mcb_trip', null, 'MCB trip, jalur kipas terputus'));
  if (prev && prev.mcb === 0 && curr.mcb === 1) out.push(mkEvent_(curr, 'mcb_restored', null, 'MCB terhubung kembali, jalur kipas tersambung'));

  // alarm null (tidak dikirim) bukan perubahan: status terakhir yang diketahui dibawa di state.alarm
  var prevKnown = prev && (prev.pzem_alarm === 0 || prev.pzem_alarm === 1);
  var alarmBefore = prevKnown ? prev.pzem_alarm === 1 : !!(state && state.alarm === true);
  if (curr.pzem_alarm === 1 && !alarmBefore) out.push(mkEvent_(curr, 'pzem_alarm', null, 'Alarm PZEM aktif'));
  if (curr.pzem_alarm === 0 && alarmBefore) out.push(mkEvent_(curr, 'pzem_alarm_cleared', null, 'Alarm PZEM kembali normal'));
  var alarmAfter = curr.pzem_alarm === 0 || curr.pzem_alarm === 1 ? curr.pzem_alarm === 1 : alarmBefore;

  var hot = state && Array.isArray(state.hot) && state.hot.length === 3
    ? state.hot.slice()
    : prev ? initialEventState(prev).hot : [false, false, false];

  var fault = [1, 2, 3].map(function (n) {
    return state ? !!(state.fault && state.fault[n - 1] === true) : !!prev && isSensorBad(prev['t' + n]);
  });

  [1, 2, 3].forEach(function (room) {
    var k = curr['k' + room];
    if (prev && prev['k' + room] !== k) {
      out.push(k === 1
        ? mkEvent_(curr, 'fan_on', room, 'Relay kipas ruang ' + room + ' menyala')
        : mkEvent_(curr, 'fan_off', room, 'Relay kipas ruang ' + room + ' mati'));
    }
    var blockedNow = k === 1 && curr.mcb === 0;
    var blockedBefore = prev ? prev['k' + room] === 1 && prev.mcb === 0 : false;
    if (blockedNow && !blockedBefore) out.push(mkEvent_(curr, 'fan_blocked', room, 'Kipas ruang ' + room + ' diperintah menyala tetapi MCB trip'));
    if (!blockedNow && blockedBefore) out.push(mkEvent_(curr, 'fan_blocked_cleared', room, 'Kipas ruang ' + room + ' tidak lagi terhalang MCB'));

    var t = curr['t' + room];
    var bad = isSensorBad(t);
    if (bad && !fault[room - 1] && prev && isSensorBad(prev['t' + room])) {
      fault[room - 1] = true;
      out.push(mkEvent_(curr, 'sensor_fault', room, 'Sensor ruang ' + room + ' tidak terbaca' + (t === null ? '' : ', suhu ' + t + ' derajat C')));
    } else if (!bad && fault[room - 1]) {
      fault[room - 1] = false;
      out.push(mkEvent_(curr, 'sensor_restored', room, 'Sensor ruang ' + room + ' terbaca lagi, suhu ' + t + ' derajat C'));
    }
    var trigger = hotTrigger_(curr, room);
    if (trigger && !hot[room - 1]) {
      hot[room - 1] = true;
      out.push(mkEvent_(curr, 'room_hot', room, t !== null && t >= HOT_ON_C
        ? 'Suhu ruang ' + room + ' mencapai ' + t + ' derajat C'
        : 'Kipas ruang ' + room + ' menyala' + (t === null ? '' : ', suhu ' + t + ' derajat C')));
    } else if (!trigger && hot[room - 1] && !bad && t < HOT_OFF_C) {
      hot[room - 1] = false;
      out.push(mkEvent_(curr, 'room_hot_cleared', room, 'Suhu ruang ' + room + ' turun ke ' + t + ' derajat C'));
    }
  });
  var next = { hot: hot };
  if (alarmAfter) next.alarm = true;
  if (plnAfter) next.pln_down = true;
  else if (lowCount > 0) next.pln_low = lowCount;
  if (fault.indexOf(true) >= 0) next.fault = fault;
  return { events: out, state: next };
}

// ---------- Salinan contract-core: rentang dan sel ----------

function resolveResolution(requested, fromS, toS) {
  if (requested && requested !== 'auto') return requested;
  var span = toS - fromS;
  if (span <= 2 * 3600) return 'raw';
  if (span <= 12 * 3600) return '1m';
  if (span <= 3 * 86400) return '5m';
  if (span <= 14 * 86400) return '15m';
  return '1h';
}

function alignRange(fromTs, toTs, bucketS) {
  if (!bucketS) return { from: fromTs, to: toTs };
  return { from: Math.floor(fromTs / bucketS) * bucketS, to: Math.ceil(toTs / bucketS) * bucketS };
}

function sanitizeCell(value) {
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) return "'" + value;
  return value;
}

function unsanitizeCell(value) {
  if (typeof value === 'string' && /^'[=+\-@\t\r]/.test(value)) return value.slice(1);
  return value;
}

// ---------- Amplop API, token ----------

function metaFor(nowS, cached, extra) {
  var m = { schema_version: SCHEMA_VERSION, server_ts: nowS, cached: !!cached };
  if (extra) Object.keys(extra).forEach(function (k) { m[k] = extra[k]; });
  return m;
}

function successEnvelope(data, nowS, cached, extraMeta) {
  return { ok: true, data: data, meta: metaFor(nowS, cached, extraMeta) };
}

function errorEnvelope(code, message, nowS) {
  return { ok: false, error: { code: code, message: message, retryable: API_ERROR_RETRYABLE[code] === true }, meta: metaFor(nowS, false) };
}

/** Banding konstan-waktu: tidak keluar lebih awal pada karakter berbeda. */
function constantTimeEqual(a, b) {
  a = String(a);
  b = String(b);
  var len = Math.max(a.length, b.length);
  var diff = a.length ^ b.length;
  for (var i = 0; i < len; i++) {
    diff |= (i < a.length ? a.charCodeAt(i) : 0) ^ (i < b.length ? b.charCodeAt(i) : 0);
  }
  return diff === 0;
}

function parseTokenList(raw) {
  if (typeof raw !== 'string') return [];
  return raw.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
}

/** Periksa semua token tanpa berhenti di yang cocok. */
function tokenMatches(provided, rawTokenList) {
  if (typeof provided !== 'string' || provided.length === 0) return false;
  var list = parseTokenList(rawTokenList);
  var ok = false;
  for (var i = 0; i < list.length; i++) {
    if (constantTimeEqual(provided, list[i])) ok = true;
  }
  return ok;
}

// ---------- Konversi baris sheet ----------

function cellNum_(v) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

function cellOrBlank_(v) { return v === null || v === undefined ? '' : sanitizeCell(v); }

function readingToRow(r, receivedAt) {
  return READING_COLUMNS.map(function (c) {
    if (c === 'received_at') return receivedAt;
    return cellOrBlank_(r[c]);
  });
}

/** Baris sheet readings -> Reading (tanpa received_at). ts_wib selalu dihitung dari ts agar tahan konversi tanggal Sheets. */
function rowToReading(row) {
  var ts = cellNum_(row[0]);
  var r = { ts: ts, ts_wib: formatWib(ts) };
  for (var i = 2; i < READING_COLUMNS.length; i++) {
    var c = READING_COLUMNS[i];
    if (c === 'received_at') continue;
    if (c === 'extra') {
      var x = row[i];
      r.extra = x === '' || x === null || x === undefined ? null : String(unsanitizeCell(x));
    } else r[c] = cellNum_(row[i]);
  }
  return r;
}

function rowReceivedAt(row) { return cellNum_(row[READING_COLUMNS.indexOf('received_at')]); }

/** Event: received_at tetap kolom terakhir sheet events. */
function eventReceivedAt(row) { return cellNum_(row[EVENT_COLUMNS.length - 1]); }

function eventToRow(ev, receivedAt) {
  return [ev.ts, sanitizeCell(ev.ts_wib), ev.type, ev.room === null ? '' : ev.room, ev.severity, sanitizeCell(ev.detail), receivedAt];
}

function rowToEvent(row) {
  var ts = cellNum_(row[0]);
  return {
    ts: ts, ts_wib: formatWib(ts), type: String(row[2]), room: cellNum_(row[3]),
    severity: String(row[4]), detail: String(unsanitizeCell(row[5]))
  };
}

function row1mToObj(row) {
  var o = {};
  READING_1M_COLUMNS.forEach(function (c, i) { o[c] = cellNum_(row[i]); });
  o.ts_wib = formatWib(o.ts);
  return o;
}

function obj1mToRow(o) {
  return READING_1M_COLUMNS.map(function (c) { return o[c] === null || o[c] === undefined ? '' : o[c]; });
}

// ---------- Agregasi 1 menit dan downsample ----------

function roundTo_(x, d) {
  var f = Math.pow(10, d);
  return Math.round(x * f) / f;
}

function stat_(values, kind) {
  var xs = values.filter(function (v) { return v !== null && v !== undefined; });
  if (!xs.length) return null;
  if (kind === 'min') return Math.min.apply(null, xs);
  if (kind === 'max') return Math.max.apply(null, xs);
  var s = 0;
  xs.forEach(function (x) { s += x; });
  return roundTo_(s / xs.length, 4);
}

function lastNonNull_(values) {
  for (var i = values.length - 1; i >= 0; i--) if (values[i] !== null && values[i] !== undefined) return values[i];
  return null;
}

/** Reading[] -> baris 1 menit (objek) untuk menit yang punya data. Hasil urut naik menurut ts. */
function buildMinuteRows(readings) {
  var groups = {};
  readings.forEach(function (r) {
    var m = Math.floor(r.ts / 60) * 60;
    (groups[m] = groups[m] || []).push(r);
  });
  return Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).map(function (m) {
    var g = groups[m].slice().sort(function (a, b) { return a.ts - b.ts; });
    var col = function (key) { return g.map(function (r) { return r[key]; }); };
    var o = { ts: m, ts_wib: formatWib(m), count: g.length };
    ['v', 'i', 'p', 'f', 'pf', 'pm_v', 'pm_i', 'pm_f'].forEach(function (k) { o[k + '_avg'] = stat_(col(k), 'avg'); });
    o.e_wh_last = lastNonNull_(col('e_wh'));
    o.pzem_alarm_max = stat_(col('pzem_alarm'), 'max');
    [1, 2, 3].forEach(function (n) {
      o['t' + n + '_avg'] = stat_(col('t' + n), 'avg');
      o['t' + n + '_min'] = stat_(col('t' + n), 'min');
      o['t' + n + '_max'] = stat_(col('t' + n), 'max');
      o['h' + n + '_avg'] = stat_(col('h' + n), 'avg');
      o['k' + n + '_last'] = lastNonNull_(col('k' + n));
      o['fan' + n + '_last'] = lastNonNull_(col('fan' + n));
    });
    o.mcb_last = lastNonNull_(col('mcb'));
    o.mcb_min = stat_(col('mcb'), 'min');
    return o;
  });
}

/** Agregasi ulang baris 1 menit ke bucket lebih besar (5m, 15m, 1h): rata-rata berbobot count, min/max, nilai terakhir. */
function rebucket(rows1m, bucketS) {
  var groups = {};
  rows1m.forEach(function (r) {
    var b = Math.floor(r.ts / bucketS) * bucketS;
    (groups[b] = groups[b] || []).push(r);
  });
  return Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).map(function (b) {
    var g = groups[b].slice().sort(function (x, y) { return x.ts - y.ts; });
    var o = { ts: b, ts_wib: formatWib(b), count: 0 };
    g.forEach(function (r) { o.count += r.count; });
    READING_1M_COLUMNS.forEach(function (c) {
      if (c === 'ts' || c === 'ts_wib' || c === 'count') return;
      var vals = g.map(function (r) { return r[c]; });
      if (/_avg$/.test(c)) {
        var s = 0, w = 0;
        g.forEach(function (r) { if (r[c] !== null && r[c] !== undefined) { s += r[c] * r.count; w += r.count; } });
        o[c] = w ? roundTo_(s / w, 4) : null;
      } else if (/_min$/.test(c)) o[c] = stat_(vals, 'min');
      else if (/_max$/.test(c)) o[c] = stat_(vals, 'max');
      else o[c] = lastNonNull_(vals);
    });
    return o;
  });
}

// ---------- Rencana POST (murni) ----------

/**
 * items: array hasil parse body. known: objek {ts_wib: true} kunci yang sudah ada. prev: Reading terakhir tersimpan atau null.
 * state: state histeresis atau null. Hasil: readings baru (urut ts), duplicates, rejected, events, prev dan state baru.
 */
function planBatch(items, nowS, known, prev, state) {
  var rejected = [];
  var good = [];
  items.forEach(function (it, index) {
    if (utf8ByteLength(JSON.stringify(it === undefined ? null : it)) > MAX_PAYLOAD_BYTES) {
      rejected.push({ index: index, code: 'PAYLOAD_TOO_LARGE', errors: ['payload melebihi ' + MAX_PAYLOAD_BYTES + ' byte'] });
      return;
    }
    var r = normalizeGatewayPayload(it, { nowS: nowS });
    if (!r.ok) {
      rejected.push({ index: index, code: r.code, errors: r.errors.map(function (e) { return e.path + ' ' + e.message; }) });
      return;
    }
    good.push({ index: index, reading: r.reading });
  });
  good.sort(function (a, b) { return a.reading.ts - b.reading.ts || a.index - b.index; });

  var seen = {};
  Object.keys(known).forEach(function (k) { seen[k] = true; });
  var fresh = [];
  var duplicates = 0;
  good.forEach(function (g) {
    var key = dedupKey(g.reading);
    if (seen[key]) { duplicates++; return; }
    seen[key] = true;
    fresh.push(g.reading);
  });

  var events = [];
  var evSeen = {};
  var curPrev = prev;
  var curState = state;
  fresh.forEach(function (r) {
    if (curPrev && r.ts <= curPrev.ts) return; // backfill: tanpa event
    var d = deriveEvents(curPrev, r, curState);
    d.events.forEach(function (ev) {
      var k = ev.ts_wib + '|' + ev.type + '|' + ev.room;
      if (!evSeen[k]) { evSeen[k] = true; events.push(ev); }
    });
    curPrev = r;
    curState = d.state;
  });
  return { readings: fresh, duplicates: duplicates, rejected: rejected, events: events, prev: curPrev, state: curState };
}

/** Reading ringkas untuk Script Properties (tanpa extra, batas 9 KB per properti). */
function slimReading(r) {
  var o = {};
  Object.keys(r).forEach(function (k) { if (k !== 'extra') o[k] = r[k]; });
  o.extra = null;
  return o;
}

// ---------- Parameter GET ----------

function parseIntParam_(params, name, required) {
  var v = params[name];
  if (v === undefined || v === null || v === '') {
    if (required) return { error: 'parameter ' + name + ' wajib' };
    return { value: null };
  }
  if (!/^\d{1,12}$/.test(String(v))) return { error: 'parameter ' + name + ' harus bilangan bulat epoch detik' };
  return { value: Number(v) };
}

/** opts: {required, defaultSpanS, nowS}. Hasil {from,to} atau {error}. */
function parseRangeParams(params, opts) {
  var f = parseIntParam_(params, 'from', opts.required);
  if (f.error) return f;
  var t = parseIntParam_(params, 'to', opts.required);
  if (t.error) return t;
  var from = f.value, to = t.value;
  if (to === null) to = opts.nowS + 1;
  if (from === null) from = to - opts.defaultSpanS;
  if (from >= to) return { error: 'from harus lebih kecil dari to' };
  return { from: from, to: to };
}

function parseResolutionParam(params) {
  var v = params.resolution === undefined || params.resolution === '' ? 'auto' : params.resolution;
  if (DOWNSAMPLE_VALUES.indexOf(v) < 0) return { error: 'resolution harus salah satu dari ' + DOWNSAMPLE_VALUES.join(', ') };
  return { value: v };
}

function parseKindParam(params) {
  var v = params.kind === undefined || params.kind === '' ? 'readings' : params.kind;
  if (v !== 'readings' && v !== 'events') return { error: 'kind harus readings atau events' };
  return { value: v };
}

function parseLimitParam(params) {
  var v = params.limit;
  if (v === undefined || v === '') return { value: DEFAULT_EVENT_LIMIT };
  if (!/^\d{1,6}$/.test(String(v)) || Number(v) < 1) return { error: 'limit harus bilangan bulat >= 1' };
  return { value: Math.min(Number(v), MAX_EVENT_LIMIT) };
}

// ---------- Pencarian baris (kolom ts) ----------

/** Indeks (0-based) pada kolom ts yang memenuhi from <= ts < to. Tahan data tak terurut. */
function matchingIndices(tsCol, from, to) {
  var out = [];
  for (var i = 0; i < tsCol.length; i++) {
    var t = tsCol[i];
    if (typeof t === 'number' && t >= from && t < to) out.push(i);
  }
  return out;
}

/** [3,4,5,9] -> [[3,3],[9,1]] sebagai pasangan [awal, panjang]. */
function indexRuns(indices) {
  var runs = [];
  indices.forEach(function (i) {
    var last = runs[runs.length - 1];
    if (last && last[0] + last[1] === i) last[1]++;
    else runs.push([i, 1]);
  });
  return runs;
}

/** Jumlah baris awal berurutan dengan ts < cutoff. */
function countLeadingBelow(tsCol, cutoff) {
  var n = 0;
  while (n < tsCol.length && typeof tsCol[n] === 'number' && tsCol[n] < cutoff) n++;
  return n;
}

// ---------- CSV ----------

function csvCell(v) {
  if (v === null || v === undefined) return '';
  var s = String(sanitizeCell(v));
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function buildCsv(header, rows) {
  var lines = [header.join(',')];
  rows.forEach(function (r) { lines.push(r.map(csvCell).join(',')); });
  return lines.join('\n') + '\n';
}

function csvFilename(kind, fromTs, toTs) {
  var d = function (t) { return formatWib(t).slice(0, 10).replace(/-/g, ''); };
  return kind + '_' + d(fromTs) + '_' + d(toTs) + '.csv';
}
