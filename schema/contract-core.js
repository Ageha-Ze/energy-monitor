// Datacenter panel data contract v2: constants and pure helpers. No ajv, safe for browsers,
// Next.js route handlers, and Google Apps Script (after bundling or copy).

export const SCHEMA_VERSION = 2; // versi amplop API; penambahan opsional hanya menaikkan versi minor paket

export const FAN_ON_C = 36;
export const FAN_OFF_C = 35;
// Alarm "rack panas" mengikuti kipas: aktif saat kipas efektif menyala atau suhu >= 36,
// hilang saat kipas mati dan suhu < 35 (keputusan Mas Girham 2026-12-25, menggantikan 40/35).
export const HOT_ON_C = 36;
export const HOT_OFF_C = 35;
// Tegangan PLN (pm_v) di bawah ini dianggap padam.
export const PLN_MIN_V = 50;
// Jumlah reading berurutan di bawah PLN_MIN_V sebelum PLN dilaporkan padam (sekitar 35 detik pada interval 7 detik).
export const PLN_DOWN_READINGS = 5;
// Suhu di bawah ini (atau null) berarti sensor tidak terbaca, bukan rack dingin.
export const SENSOR_MIN_C = 10;
export const DEFAULT_TOPIC = 'datacenter/panel/smart_edge_module/telemetry';
export const DEFAULT_WS_URL = 'wss://broker.emqx.io:8084/mqtt';
export const EXPECTED_INTERVAL_S = 5;
export const STALE_AFTER_S = 30;
export const TS_MAX_FUTURE_S = 60;
export const POST_MAX_PAST_S = 7 * 24 * 3600;
export const MAX_POST_ITEMS = 200;
export const MAX_PAYLOAD_BYTES = 4096;
export const MAX_POST_BODY_BYTES = 1048576;
export const FROZEN_MIN_SPAN_S = 120;
export const WIB_OFFSET_S = 7 * 3600;

/** Ruang 1..3 punya sensor MD02 dan kipas bernomor sama; ruang 4 berisi relay dan MCB. */
export const ROOMS = Object.freeze([
  Object.freeze({ id: 1, label: 'Ruang 1', sensor: 1, fan: 1, relay: false, mcb: false }),
  Object.freeze({ id: 2, label: 'Ruang 2', sensor: 2, fan: 2, relay: false, mcb: false }),
  Object.freeze({ id: 3, label: 'Ruang 3', sensor: 3, fan: 3, relay: false, mcb: false }),
  Object.freeze({ id: 4, label: 'Ruang 4', sensor: null, fan: null, relay: true, mcb: true }),
]);

export const DOWNSAMPLE_VALUES = ['auto', 'raw', '1m', '5m', '15m', '1h'];
export const DOWNSAMPLE_BUCKET_S = { raw: 0, '1m': 60, '5m': 300, '15m': 900, '1h': 3600 };
export const MAX_RANGE_S = 90 * 24 * 3600;
export const MAX_RANGE_ROWS = 20000;
export const DEFAULT_EVENT_LIMIT = 200;
export const MAX_EVENT_LIMIT = 500;

export const EVENT_TYPES = [
  'mcb_trip', 'mcb_restored', 'fan_on', 'fan_off', 'fan_blocked', 'fan_blocked_cleared',
  'room_hot', 'room_hot_cleared', 'pzem_alarm', 'pzem_alarm_cleared', 'pln_down', 'pln_restored', 'sensor_fault', 'sensor_restored',
];
export const EVENT_SEVERITY = {
  mcb_trip: 'critical',
  mcb_restored: 'info',
  fan_on: 'info',
  fan_off: 'info',
  fan_blocked: 'critical',
  fan_blocked_cleared: 'info',
  room_hot: 'warning',
  room_hot_cleared: 'info',
  pzem_alarm: 'warning',
  pzem_alarm_cleared: 'info',
  pln_down: 'critical',
  pln_restored: 'info',
  sensor_fault: 'warning',
  sensor_restored: 'info',
};

/** Kolom sheet, urutan tetap. Kolom baru hanya boleh ditambahkan di ujung agar baris lama tetap sejajar. */
export const READING_COLUMNS = [
  'ts', 'ts_wib', 'v', 'i', 'p', 'e_wh', 'f', 'pf', 'pzem_alarm',
  't1', 'h1', 't2', 'h2', 't3', 'h3', 'k1', 'k2', 'k3', 'mcb', 'fan1', 'fan2', 'fan3', 'extra', 'received_at', 'pm_v', 'pm_i', 'pm_f',
];
export const READING_1M_COLUMNS = [
  'ts', 'ts_wib', 'count', 'v_avg', 'i_avg', 'p_avg', 'e_wh_last', 'f_avg', 'pf_avg', 'pzem_alarm_max',
  't1_avg', 't1_min', 't1_max', 'h1_avg', 't2_avg', 't2_min', 't2_max', 'h2_avg', 't3_avg', 't3_min', 't3_max', 'h3_avg',
  'k1_last', 'k2_last', 'k3_last', 'mcb_last', 'mcb_min', 'fan1_last', 'fan2_last', 'fan3_last',
  'pm_v_avg', 'pm_i_avg', 'pm_f_avg',
];
export const EVENT_COLUMNS = ['ts', 'ts_wib', 'type', 'room', 'severity', 'detail', 'received_at'];
export const SHEET_NAMES = { readings: 'readings', readings_1m: 'readings_1m', events: 'events' };

// ---------- Waktu WIB ----------

const WIB_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/;
const pad = (n, w = 2) => String(n).padStart(w, '0');

/** "YYYY-MM-DD HH:mm:ss" (WIB, UTC+7 tanpa DST) -> epoch detik, atau null bila format atau tanggal salah. */
export function parseWibTimestamp(text) {
  if (typeof text !== 'string') return null;
  const m = WIB_RE.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const chk = new Date(ms);
  // tolak tanggal yang bergeser (mis. 30 Februari)
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d) return null;
  return ms / 1000 - WIB_OFFSET_S;
}

/** epoch detik -> "YYYY-MM-DD HH:mm:ss" WIB. */
export function formatWib(epochS) {
  const dt = new Date((epochS + WIB_OFFSET_S) * 1000);
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())} ` +
    `${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())}`;
}

/** Jendela waktu: null bila wajar, selain itu { code, message }. */
export function checkTsWindow(ts, nowS, { maxPastS = POST_MAX_PAST_S, maxFutureS = TS_MAX_FUTURE_S } = {}) {
  if (ts > nowS + maxFutureS) return { code: 'TS_IN_FUTURE', message: `timestamp lebih dari ${maxFutureS} detik di depan` };
  if (ts < nowS - maxPastS) return { code: 'TS_TOO_OLD', message: `timestamp lebih dari ${maxPastS} detik di belakang` };
  return null;
}

// ---------- Normalisasi ----------

const PZEM_RANGES = {
  v: [0, 300], i: [0, 100], p: [0, 25000], e_wh: [0, Infinity], e_kwh: [0, Infinity], f: [0, 70], pf: [0, 1],
};
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const has = (o, k) => Object.hasOwn(o, k);
const KNOWN_TOP = ['timestamp', 'pzem', 'md02', 'control', 'mcbClosedStatus', 'pm'];
const PM_KEYS = ['v', 'i', 'f'];

/** Kipas efektif: menyala hanya bila perintah relay 1 dan MCB terhubung. */
export function effectiveFan(k, mcb) {
  return k === 1 && mcb === 1 ? 1 : 0;
}

/** Kunci dedup: timestamp teks asli. */
export function dedupKey(reading) {
  return reading.ts_wib;
}

function numOrNull(obj, key, [lo, hi], path, errors) {
  if (!has(obj, key)) { errors.push({ path: `${path}/${key}`, message: 'wajib ada' }); return null; }
  const x = obj[key];
  if (x === null) return null;
  if (typeof x !== 'number' || !Number.isFinite(x)) { errors.push({ path: `${path}/${key}`, message: 'harus angka atau null' }); return null; }
  if (x < lo || x > hi) errors.push({ path: `${path}/${key}`, message: `di luar rentang ${lo}..${hi}` });
  return x;
}

/** Kunci tak dikenal di objek bersarang tidak membuat payload invalid: salin ke target[name] agar tersimpan di extra. */
function keepUnknown(obj, known, target, name) {
  const rest = Object.keys(obj).filter((k) => !known.includes(k));
  if (rest.length) target[name] = { ...target[name], ...Object.fromEntries(rest.map((k) => [k, obj[k]])) };
}

/**
 * Validasi struktur dan rentang secara manual, lalu ubah ke Reading.
 * opts.nowS: waktu terima (default sekarang). opts.checkTs: periksa jendela waktu (default true).
 * Hasil: { ok:true, reading } | { ok:false, code, errors:[{path,message}] }.
 * code: SCHEMA_INVALID | TS_IN_FUTURE | TS_TOO_OLD.
 */
export function normalizeGatewayPayload(raw, { nowS, checkTs = true } = {}) {
  const errors = [];
  if (!isObj(raw)) return { ok: false, code: 'SCHEMA_INVALID', errors: [{ path: '', message: 'payload harus objek' }] };

  let ts = null;
  if (typeof raw.timestamp !== 'string') errors.push({ path: '/timestamp', message: 'wajib, string' });
  else {
    ts = parseWibTimestamp(raw.timestamp);
    if (ts === null) errors.push({ path: '/timestamp', message: 'format harus YYYY-MM-DD HH:mm:ss dan tanggal valid' });
  }

  const nested = {};
  const pz = {};
  if (!isObj(raw.pzem)) errors.push({ path: '/pzem', message: 'wajib, objek' });
  else {
    keepUnknown(raw.pzem, [...Object.keys(PZEM_RANGES), 'alarm'], nested, 'pzem');
    // kunci yang tidak dikirim = null
    for (const [k, range] of Object.entries(PZEM_RANGES)) pz[k] = has(raw.pzem, k) ? numOrNull(raw.pzem, k, range, '/pzem', errors) : null;
    if (has(raw.pzem, 'alarm') && ![0, 1, null].includes(raw.pzem.alarm)) errors.push({ path: '/pzem/alarm', message: 'harus 0, 1, atau null' });
    pz.alarm = raw.pzem.alarm ?? null;
  }

  const pm = { v: null, i: null, f: null };
  if (has(raw, 'pm')) {
    if (!isObj(raw.pm)) errors.push({ path: '/pm', message: 'harus objek' });
    else {
      keepUnknown(raw.pm, PM_KEYS, nested, 'pm');
      for (const k of PM_KEYS) pm[k] = has(raw.pm, k) ? numOrNull(raw.pm, k, PZEM_RANGES[k], '/pm', errors) : null;
    }
  }

  const md = { 1: {}, 2: {}, 3: {} };
  if (!isObj(raw.md02)) errors.push({ path: '/md02', message: 'wajib, objek' });
  else {
    keepUnknown(raw.md02, ['1', '2', '3'], nested, 'md02');
    for (const n of ['1', '2', '3']) {
      const p = `/md02/${n}`;
      if (!has(raw.md02, n) || !isObj(raw.md02[n])) { errors.push({ path: p, message: 'wajib, objek' }); continue; }
      const unknown = {};
      keepUnknown(raw.md02[n], ['temperature', 'humidity'], unknown, n);
      if (unknown[n]) nested.md02 = { ...nested.md02, ...unknown };
      md[n].t = numOrNull(raw.md02[n], 'temperature', [-20, 100], p, errors);
      md[n].h = numOrNull(raw.md02[n], 'humidity', [0, 100], p, errors);
    }
  }

  const k = {};
  if (!isObj(raw.control)) errors.push({ path: '/control', message: 'wajib, objek' });
  else {
    keepUnknown(raw.control, ['k1', 'k2', 'k3', 'k4'], nested, 'control');
    for (const key of ['k1', 'k2', 'k3']) {
      if (!has(raw.control, key)) errors.push({ path: `/control/${key}`, message: 'wajib ada' });
      else if (raw.control[key] !== 0 && raw.control[key] !== 1) errors.push({ path: `/control/${key}`, message: 'harus 0 atau 1' });
      k[key] = raw.control[key];
    }
    if (has(raw.control, 'k4') && raw.control.k4 !== 0 && raw.control.k4 !== 1) errors.push({ path: '/control/k4', message: 'harus 0 atau 1' });
  }

  let mcb = null;
  const m = raw.mcbClosedStatus;
  if (m === 1 || m === true) mcb = 1;
  else if (m === 0 || m === false) mcb = 0;
  else errors.push({ path: '/mcbClosedStatus', message: 'harus 0, 1, true, atau false' });

  if (errors.length) return { ok: false, code: 'SCHEMA_INVALID', errors };

  if (checkTs) {
    const now = nowS ?? Math.floor(Date.now() / 1000);
    const w = checkTsWindow(ts, now);
    if (w) return { ok: false, code: w.code, errors: [{ path: '/timestamp', message: w.message }] };
  }

  const extras = { ...nested };
  for (const key of Object.keys(raw)) if (!KNOWN_TOP.includes(key)) extras[key] = raw[key];
  const extraText = Object.keys(extras).length ? JSON.stringify(extras) : null;

  return {
    ok: true,
    reading: {
      ts, ts_wib: raw.timestamp,
      v: pz.v, i: pz.i, p: pz.p, e_wh: pz.e_wh, f: pz.f, pf: pz.pf, pzem_alarm: pz.alarm,
      t1: md[1].t, h1: md[1].h, t2: md[2].t, h2: md[2].h, t3: md[3].t, h3: md[3].h,
      k1: k.k1, k2: k.k2, k3: k.k3, mcb,
      fan1: effectiveFan(k.k1, mcb), fan2: effectiveFan(k.k2, mcb), fan3: effectiveFan(k.k3, mcb),
      // melebihi batas reading.schema: dibuang, pengukuran tetap diterima
      extra: extraText && extraText.length <= MAX_PAYLOAD_BYTES ? extraText : null,
      pm_v: pm.v, pm_i: pm.i, pm_f: pm.f,
    },
  };
}

function byteLength(raw) {
  return typeof raw === 'string' ? new TextEncoder().encode(raw).length : raw.byteLength;
}

/** Teks atau bytes mentah dari MQTT: batas 4 KB, parse JSON, lalu normalizeGatewayPayload. code tambahan: PAYLOAD_TOO_LARGE, INVALID_JSON. */
export function normalizeGatewayRaw(raw, opts = {}) {
  if (byteLength(raw) > MAX_PAYLOAD_BYTES) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', errors: [{ path: '', message: `payload melebihi ${MAX_PAYLOAD_BYTES} byte` }] };
  }
  const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  let obj;
  try { obj = JSON.parse(text); } catch (e) {
    return { ok: false, code: 'INVALID_JSON', errors: [{ path: '', message: String(e.message) }] };
  }
  return normalizeGatewayPayload(obj, opts);
}

/**
 * Body POST: objek tunggal atau array 1..MAX_POST_ITEMS. Hasil per item sesuai urutan.
 * { ok:true, results:[normalizeResult] } | { ok:false, code:'SCHEMA_INVALID', errors }.
 */
export function normalizePostBody(body, opts = {}) {
  const items = Array.isArray(body) ? body : [body];
  if (Array.isArray(body) && (body.length < 1 || body.length > MAX_POST_ITEMS)) {
    return { ok: false, code: 'SCHEMA_INVALID', errors: [{ path: '', message: `array harus 1 sampai ${MAX_POST_ITEMS} item` }] };
  }
  if (!Array.isArray(body) && !isObj(body)) {
    return { ok: false, code: 'SCHEMA_INVALID', errors: [{ path: '', message: 'body harus objek atau array objek' }] };
  }
  return { ok: true, results: items.map((it) => normalizeGatewayPayload(it, opts)) };
}

// ---------- Data beku ----------

const MEASURE_KEYS = ['v', 'i', 'p', 'e_wh', 'f', 'pf', 't1', 'h1', 't2', 'h2', 't3', 'h3', 'pm_v', 'pm_i'];
const isPresent = (x) => x !== null && x !== undefined;

/**
 * True bila semua nilai pengukuran identik di seluruh jendela dan jendela membentang
 * setidaknya minSpanS detik (selisih ts terbesar dan terkecil). Status relay tidak dihitung.
 * Nilai null (atau field yang belum ada) diabaikan; tanpa satu pun nilai tidak dianggap beku.
 */
export function isFrozen(readings, minSpanS = FROZEN_MIN_SPAN_S) {
  if (!Array.isArray(readings) || readings.length < 2) return false;
  let lo = Infinity, hi = -Infinity;
  for (const r of readings) { lo = Math.min(lo, r.ts); hi = Math.max(hi, r.ts); }
  if (hi - lo < minSpanS) return false;
  let seen = false;
  const same = MEASURE_KEYS.every((key) => {
    const values = readings.map((r) => r[key]).filter(isPresent);
    if (values.length) seen = true;
    return values.every((x) => x === values[0]);
  });
  return same && seen;
}

// ---------- Event ----------

function mk(curr, type, room, detail) {
  return { ts: curr.ts, ts_wib: curr.ts_wib, type, room, severity: EVENT_SEVERITY[type], detail };
}

/** Sensor suhu tidak terbaca: null atau di bawah SENSOR_MIN_C. */
export function isSensorBad(t) {
  return t === null || t === undefined || t < SENSOR_MIN_C;
}

/** Syarat alarm rack muncul: kipas efektif menyala (kN = 1 dan mcb = 1) atau suhu >= HOT_ON_C. */
function hotTrigger(r, n) {
  return effectiveFan(r[`k${n}`], r.mcb) === 1 || (r[`t${n}`] !== null && r[`t${n}`] >= HOT_ON_C);
}

/** State histeresis awal dari satu Reading: ruang dianggap hot bila kipas menyala atau suhu >= HOT_ON_C. */
export function initialEventState(reading) {
  return { hot: [1, 2, 3].map((n) => hotTrigger(reading, n)) };
}

/**
 * Event dari dua Reading berurutan, dengan state histeresis suhu.
 * deriveEvents(prev, curr, state = null) -> { events, state }. Simpan state keluaran dan berikan lagi pada panggilan berikutnya
 * (Apps Script: Script Properties; web: memori).
 * Sensor bermasalah baru dilaporkan setelah dua reading berurutan, karena gateway mengirim satu pesan berisi 0 saat baru menyala.
 * PLN padam menunggu PLN_DOWN_READINGS reading berurutan (dihitung di state.pln_low), karena kabel power meter yang longgar
 * memberi 0 V sesaat. Sensor bermasalah tidak menghapus alarm panas.
 * PLN: pm_v < PLN_MIN_V = padam. pm_v null bukan perubahan; status terakhir yang diketahui dibawa di state.pln_down.
 * Urutan event: PLN, MCB, PZEM, lalu ruang 1..3 (kipas, terhalang, sensor, panas).
 * prev null: tidak ada event, kecuali kondisi buruk yang sudah aktif (pln_down, mcb_trip, fan_blocked, room_hot, pzem_alarm) dilaporkan sekali.
 * Histeresis: state.hot[n-1] jadi true saat kipas efektif menyala atau suhu >= HOT_ON_C (event room_hot), kembali false
 * hanya saat kipas mati dan suhu < HOT_OFF_C (event room_hot_cleared); selain itu state dipertahankan, termasuk saat suhu null dan kipas mati.
 * state null: dengan prev, diinisialisasi dari prev (initialEventState); tanpa prev, semua false sehingga ruang yang sudah panas
 * di curr dilaporkan sekali.
 */
export function deriveEvents(prev, curr, state = null) {
  const out = [];
  const plnKnown = (r) => !!r && typeof r.pm_v === 'number';
  const plnLow = (r) => plnKnown(r) && r.pm_v < PLN_MIN_V;
  const plnBefore = state?.pln_down === true;
  const lowBefore = state ? state.pln_low ?? 0 : plnLow(prev) ? 1 : 0;
  const lowCount = !plnKnown(curr) ? lowBefore : plnLow(curr) ? lowBefore + 1 : 0;
  const plnAfter = plnKnown(curr) ? plnLow(curr) && (plnBefore || lowCount >= PLN_DOWN_READINGS) : plnBefore;
  if (plnAfter && !plnBefore) out.push(mk(curr, 'pln_down', null, `PLN padam, tegangan Panel LVMDP ${curr.pm_v} V`));
  if (!plnAfter && plnBefore) out.push(mk(curr, 'pln_restored', null, `PLN kembali, tegangan Panel LVMDP ${curr.pm_v} V`));

  if (curr.mcb === 0 && (!prev || prev.mcb !== 0)) out.push(mk(curr, 'mcb_trip', null, 'MCB trip, jalur kipas terputus'));
  if (prev && prev.mcb === 0 && curr.mcb === 1) out.push(mk(curr, 'mcb_restored', null, 'MCB terhubung kembali, jalur kipas tersambung'));

  // alarm null (tidak dikirim) bukan perubahan: status terakhir yang diketahui dibawa di state.alarm
  const prevKnown = prev && (prev.pzem_alarm === 0 || prev.pzem_alarm === 1);
  const alarmBefore = prevKnown ? prev.pzem_alarm === 1 : state?.alarm === true;
  if (curr.pzem_alarm === 1 && !alarmBefore) out.push(mk(curr, 'pzem_alarm', null, 'Alarm PZEM aktif'));
  if (curr.pzem_alarm === 0 && alarmBefore) out.push(mk(curr, 'pzem_alarm_cleared', null, 'Alarm PZEM kembali normal'));
  const alarmAfter = curr.pzem_alarm === 0 || curr.pzem_alarm === 1 ? curr.pzem_alarm === 1 : alarmBefore;

  const hot = state && Array.isArray(state.hot) && state.hot.length === 3
    ? [...state.hot]
    : prev ? initialEventState(prev).hot : [false, false, false];

  const fault = [1, 2, 3].map((n) => (state ? state.fault?.[n - 1] === true : !!prev && isSensorBad(prev[`t${n}`])));

  for (const room of [1, 2, 3]) {
    const k = curr[`k${room}`];
    if (prev && prev[`k${room}`] !== k) {
      out.push(k === 1
        ? mk(curr, 'fan_on', room, `Relay kipas ruang ${room} menyala`)
        : mk(curr, 'fan_off', room, `Relay kipas ruang ${room} mati`));
    }
    const blockedNow = k === 1 && curr.mcb === 0;
    const blockedBefore = prev ? prev[`k${room}`] === 1 && prev.mcb === 0 : false;
    if (blockedNow && !blockedBefore) out.push(mk(curr, 'fan_blocked', room, `Kipas ruang ${room} diperintah menyala tetapi MCB trip`));
    if (!blockedNow && blockedBefore) out.push(mk(curr, 'fan_blocked_cleared', room, `Kipas ruang ${room} tidak lagi terhalang MCB`));

    const t = curr[`t${room}`];
    const bad = isSensorBad(t);
    if (bad && !fault[room - 1] && prev && isSensorBad(prev[`t${room}`])) {
      fault[room - 1] = true;
      out.push(mk(curr, 'sensor_fault', room, `Sensor ruang ${room} tidak terbaca${t === null ? '' : `, suhu ${t} derajat C`}`));
    } else if (!bad && fault[room - 1]) {
      fault[room - 1] = false;
      out.push(mk(curr, 'sensor_restored', room, `Sensor ruang ${room} terbaca lagi, suhu ${t} derajat C`));
    }
    const trigger = hotTrigger(curr, room);
    if (trigger && !hot[room - 1]) {
      hot[room - 1] = true;
      out.push(mk(curr, 'room_hot', room, t !== null && t >= HOT_ON_C
        ? `Suhu ruang ${room} mencapai ${t} derajat C`
        : `Kipas ruang ${room} menyala${t === null ? '' : `, suhu ${t} derajat C`}`));
    } else if (!trigger && hot[room - 1] && !bad && t < HOT_OFF_C) {
      hot[room - 1] = false;
      out.push(mk(curr, 'room_hot_cleared', room, `Suhu ruang ${room} turun ke ${t} derajat C`));
    }
  }
  const next = { hot };
  if (alarmAfter) next.alarm = true;
  if (plnAfter) next.pln_down = true;
  else if (lowCount > 0) next.pln_low = lowCount;
  if (fault.includes(true)) next.fault = fault;
  return { events: out, state: next };
}

// ---------- Rentang dan resolusi ----------

/** Resolusi nyata untuk parameter resolution; auto dipilih dari panjang rentang. */
export function resolveResolution(requested, fromS, toS) {
  if (requested && requested !== 'auto') return requested;
  const span = toS - fromS;
  if (span <= 2 * 3600) return 'raw';
  if (span <= 12 * 3600) return '1m';
  if (span <= 3 * 86400) return '5m';
  if (span <= 14 * 86400) return '15m';
  return '1h';
}

/** Rentang bucket diperlebar ke bucket utuh pada grid epoch UTC; raw (0) tidak diubah. */
export function alignRange(fromTs, toTs, bucketS) {
  if (!bucketS) return { from: fromTs, to: toTs };
  return { from: Math.floor(fromTs / bucketS) * bucketS, to: Math.ceil(toTs / bucketS) * bucketS };
}

// ---------- Sheet dan error ----------

/** Penjaga formula untuk sel teks sheet. Non-string tidak diubah. */
export function sanitizeCell(value) {
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) return `'${value}`;
  return value;
}
export function unsanitizeCell(value) {
  if (typeof value === 'string' && /^'[=+\-@\t\r]/.test(value)) return value.slice(1);
  return value;
}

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
export const ROUTE_ERROR_RETRYABLE = { ...API_ERROR_RETRYABLE, UPSTREAM_UNAVAILABLE: true };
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
