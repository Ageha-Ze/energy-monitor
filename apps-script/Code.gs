// Code.gs: I/O Google untuk kontrak v2 panel datacenter (docs/data-contract.md). Logika murni ada di Lib.gs.

var LOCK_WAIT_MS = 20000;
var MAINT_LOCK_WAIT_MS = 30000;
var DEDUP_WINDOW = 2000; // sekitar 2,8 jam pada interval 5 detik
var DEDUP_CACHE_KEY = 'dd_keys';
var DEDUP_CACHE_S = 21600; // maksimum CacheService
var LATEST_CACHE_KEY = 'latest';
var LATEST_CACHE_S = 5;
var AGG_SETTLE_S = 90;
var AGG_MAX_MINUTES = 360;
var ROW_GROW_CHUNK = 2000;
var DELETE_CHUNK = 20000;
var MAINT_TIME_BUDGET_MS = 4.5 * 60 * 1000;
var CELL_WARN_THRESHOLD = 8500000;
var CELL_LIMIT = 10000000;
var RETENTION_DEFAULT_DAYS = { RETENTION_RAW_DAYS: 7, RETENTION_1M_DAYS: 45, RETENTION_EVENTS_DAYS: 180 };

var READINGS_TEXT_COLS = [2, 23];
var READINGS_1M_TEXT_COLS = [2];
var EVENTS_TEXT_COLS = [2, 3, 5, 6];

// ---------- Entry point ----------

function nowS_() { return Math.floor(Date.now() / 1000); }

function jsonOutput_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function apiFail_(code, message) {
  var e = new Error(message);
  e.apiCode = code;
  return e;
}

function fail_(err, nowS) {
  if (err && err.apiCode) return jsonOutput_(errorEnvelope(err.apiCode, err.message, nowS));
  console.error(err && err.stack ? err.stack : String(err));
  return jsonOutput_(errorEnvelope('INTERNAL', 'kesalahan internal', nowS));
}

function authorized_(e) {
  var token = e && e.parameter ? e.parameter.token : undefined;
  var list = PropertiesService.getScriptProperties().getProperty('API_TOKENS');
  return tokenMatches(token, list);
}

function acquireLock_(waitMs) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs)) throw apiFail_('LOCK_TIMEOUT', 'server sibuk, coba lagi');
  return lock;
}

function doPost(e) {
  var nowS = nowS_();
  try {
    if (!authorized_(e)) return jsonOutput_(errorEnvelope('UNAUTHORIZED', 'token tidak valid', nowS));
    var contents = e && e.postData ? e.postData.contents : undefined;
    if (typeof contents !== 'string' || contents.length === 0) throw apiFail_('BAD_REQUEST', 'body kosong');
    if (utf8ByteLength(contents) > MAX_POST_BODY_BYTES) throw apiFail_('PAYLOAD_TOO_LARGE', 'body melebihi ' + MAX_POST_BODY_BYTES + ' byte');
    var body;
    try { body = JSON.parse(contents); } catch (err) { throw apiFail_('BAD_REQUEST', 'JSON rusak'); }
    if (Array.isArray(body)) {
      if (body.length < 1 || body.length > MAX_POST_ITEMS) throw apiFail_('BAD_REQUEST', 'array harus 1 sampai ' + MAX_POST_ITEMS + ' item');
    } else if (!isObj_(body)) throw apiFail_('BAD_REQUEST', 'body harus objek atau array objek');
    var items = Array.isArray(body) ? body : [body];

    var lock = acquireLock_(LOCK_WAIT_MS);
    var data;
    try { data = processBatch_(items, nowS); } finally { lock.releaseLock(); }
    return jsonOutput_(successEnvelope(data, nowS, false));
  } catch (err) {
    return fail_(err, nowS);
  }
}

function doGet(e) {
  var nowS = nowS_();
  try {
    if (!authorized_(e)) return jsonOutput_(errorEnvelope('UNAUTHORIZED', 'token tidak valid', nowS));
    var params = (e && e.parameter) || {};
    var action = params.action;
    var res;
    if (action === 'latest') res = getLatest_(nowS);
    else if (action === 'range') res = getRange_(params, nowS);
    else if (action === 'events') res = getEvents_(params, nowS);
    else if (action === 'export_csv') res = getExportCsv_(params, nowS);
    else throw apiFail_('INVALID_ACTION', 'action tidak dikenal');
    return jsonOutput_(successEnvelope(res.data, nowS, !!res.cached, res.meta));
  } catch (err) {
    return fail_(err, nowS);
  }
}

// ---------- Akses sheet ----------

function getSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('spreadsheet tidak ditemukan (set SPREADSHEET_ID atau pakai script yang terikat ke Sheet)');
  return ss;
}

function sheet_(ss, name) {
  var s = ss.getSheetByName(name);
  if (!s) throw new Error('sheet ' + name + ' tidak ada, jalankan setup()');
  return s;
}

function readTs_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return r[0]; });
}

function readRows_(sheet, runs, ncols) {
  var out = [];
  runs.forEach(function (run) {
    var vals = sheet.getRange(run[0] + 2, 1, run[1], Math.min(ncols, sheet.getMaxColumns())).getValues();
    for (var i = 0; i < vals.length; i++) out.push(vals[i]);
  });
  return out;
}

function readTail_(sheet, n, ncols) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var cnt = Math.min(n, last - 1);
  return sheet.getRange(last - cnt + 1, 1, cnt, Math.min(ncols, sheet.getMaxColumns())).getValues();
}

/**
 * Lengkapi sel header yang belum ada di ujung kanan (kolom baru dari versi script baru).
 * Data dan header lama tidak diubah. Dipanggil hanya di jalur tulis, di dalam lock.
 */
function ensureHeaders_(sheet, header) {
  var n = header.length;
  if (sheet.getMaxColumns() < n) sheet.insertColumnsAfter(sheet.getMaxColumns(), n - sheet.getMaxColumns());
  var current = sheet.getRange(1, 1, 1, n).getValues()[0];
  var filled = n;
  while (filled > 0 && current[filled - 1] === '') filled--;
  if (filled < n) sheet.getRange(1, filled + 1, 1, n - filled).setValues([header.slice(filled)]);
}

/** Tambah baris di akhir. Format teks dipasang sebelum nilai agar "2026-12-20 15:54:00" tidak diubah jadi tanggal. */
function appendRows_(sheet, rows, textCols) {
  if (!rows.length) return;
  var ncols = rows[0].length;
  var last = Math.max(sheet.getLastRow(), 1);
  var need = last + rows.length;
  var max = sheet.getMaxRows();
  if (need > max) sheet.insertRowsAfter(max, Math.max(need - max, ROW_GROW_CHUNK));
  textCols.forEach(function (c) { sheet.getRange(last + 1, c, rows.length, 1).setNumberFormat('@'); });
  sheet.getRange(last + 1, 1, rows.length, ncols).setValues(rows);
}

function deleteRowsSafe_(sheet, startRow, count) {
  // Sheets tidak mengizinkan menghapus semua baris non-beku
  if (count >= sheet.getMaxRows() - 1) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
  sheet.deleteRows(startRow, count);
}

function numProp_(props, key) {
  var v = props.getProperty(key);
  if (v === null || v === undefined || v === '') return null;
  var n = Number(v);
  return isFinite(n) ? n : null;
}

function jsonProp_(props, key) {
  var v = props.getProperty(key);
  if (!v) return null;
  try { return JSON.parse(v); } catch (e) { return null; }
}

function retentionDays_(props, key) {
  var n = numProp_(props, key);
  return n !== null && n > 0 ? n : RETENTION_DEFAULT_DAYS[key];
}

// ---------- POST ----------

function loadKnownKeys_(readingsSheet) {
  var cache = CacheService.getScriptCache();
  var cached = cache.get(DEDUP_CACHE_KEY);
  var list = null;
  if (cached) {
    try { list = JSON.parse(cached); } catch (e) { list = null; }
  }
  if (!Array.isArray(list)) {
    list = readTail_(readingsSheet, DEDUP_WINDOW, READING_COLUMNS.length).map(function (r) { return formatWib(cellNum_(r[0])); });
  } else {
    // selalu cocokkan juga dengan baris terakhir sheet
    readTail_(readingsSheet, 5, READING_COLUMNS.length).forEach(function (r) {
      var k = formatWib(cellNum_(r[0]));
      if (list.indexOf(k) < 0) list.push(k);
    });
  }
  return list;
}

function loadPrev_(props, readingsSheet) {
  var p = jsonProp_(props, 'LAST_READING');
  if (p && typeof p.ts === 'number') return p;
  var best = null;
  readTail_(readingsSheet, 20, READING_COLUMNS.length).forEach(function (row) {
    var r = rowToReading(row);
    if (!best || r.ts >= best.ts) best = r;
  });
  return best;
}

function processBatch_(items, nowS) {
  var ss = getSpreadsheet_();
  var readingsSheet = sheet_(ss, SHEET_NAMES.readings);
  var props = PropertiesService.getScriptProperties();
  var cache = CacheService.getScriptCache();

  var keyList = loadKnownKeys_(readingsSheet);
  var known = {};
  keyList.forEach(function (k) { known[k] = true; });
  var prev = loadPrev_(props, readingsSheet);
  var state = jsonProp_(props, 'EVENT_STATE');

  var plan = planBatch(items, nowS, known, prev, state);

  if (plan.readings.length) {
    ensureHeaders_(readingsSheet, READING_COLUMNS);
    appendRows_(readingsSheet, plan.readings.map(function (r) { return readingToRow(r, nowS); }), READINGS_TEXT_COLS);
  }
  if (plan.events.length) {
    var eventsSheet = sheet_(ss, SHEET_NAMES.events);
    var recent = {};
    readTail_(eventsSheet, 20, EVENT_COLUMNS.length).forEach(function (row) {
      var ev = rowToEvent(row);
      recent[ev.ts_wib + '|' + ev.type + '|' + ev.room] = true;
    });
    var evs = plan.events.filter(function (ev) { return !recent[ev.ts_wib + '|' + ev.type + '|' + ev.room]; });
    appendRows_(eventsSheet, evs.map(function (ev) { return eventToRow(ev, nowS); }), EVENTS_TEXT_COLS);
  }

  if (plan.readings.length) {
    var updates = {};
    if (plan.prev && plan.prev !== prev) {
      updates.LAST_READING = JSON.stringify(slimReading(plan.prev));
      updates.EVENT_STATE = JSON.stringify(plan.state);
    }
    // data lama yang masuk di belakang watermark agregasi: tandai agar menit itu dihitung ulang
    var wm = numProp_(props, 'AGG_WATERMARK');
    if (wm !== null) {
      var dirty = numProp_(props, 'AGG_DIRTY_FROM');
      plan.readings.forEach(function (r) {
        var m = Math.floor(r.ts / 60) * 60;
        if (m < wm && (dirty === null || m < dirty)) dirty = m;
      });
      if (dirty !== null) updates.AGG_DIRTY_FROM = String(dirty);
    }
    if (Object.keys(updates).length) props.setProperties(updates);

    var newList = keyList.concat(plan.readings.map(dedupKey));
    if (newList.length > DEDUP_WINDOW) newList = newList.slice(newList.length - DEDUP_WINDOW);
    cache.put(DEDUP_CACHE_KEY, JSON.stringify(newList), DEDUP_CACHE_S);
    cache.remove(LATEST_CACHE_KEY);
  }
  return { accepted: plan.readings.length, duplicates: plan.duplicates, rejected: plan.rejected };
}

// ---------- GET ----------

function pickCols_(o, cols) {
  var out = {};
  cols.forEach(function (c) { out[c] = o[c] === undefined ? null : o[c]; });
  return out;
}

function getLatest_(nowS) {
  var cache = CacheService.getScriptCache();
  var cached = cache.get(LATEST_CACHE_KEY);
  var snap = null;
  if (cached) { try { snap = JSON.parse(cached); } catch (e) { snap = null; } }
  var fromCache = !!snap;
  if (!snap) {
    var ss = getSpreadsheet_();
    var best = null, bestRow = null;
    readTail_(sheet_(ss, SHEET_NAMES.readings), 20, READING_COLUMNS.length).forEach(function (row) {
      var r = rowToReading(row);
      if (!best || r.ts >= best.ts) { best = r; bestRow = row; }
    });
    var evRows = readTail_(sheet_(ss, SHEET_NAMES.events), 20, EVENT_COLUMNS.length).map(rowToEvent).reverse();
    evRows = stableSortDesc_(evRows).slice(0, 20);
    snap = { reading: best, received_at: bestRow ? rowReceivedAt(bestRow) : null, events: evRows };
    cache.put(LATEST_CACHE_KEY, JSON.stringify(snap), LATEST_CACHE_S);
  }
  var age = snap.reading && snap.received_at !== null ? Math.max(0, nowS - snap.received_at) : null;
  return { data: { reading: snap.reading, age_s: age, events: snap.events }, cached: fromCache };
}

function stableSortDesc_(events) {
  return events.map(function (ev, i) { return { ev: ev, i: i }; })
    .sort(function (a, b) { return b.ev.ts - a.ev.ts || a.i - b.i; })
    .map(function (x) { return x.ev; });
}

function readReadingPairs_(from, to, limit) {
  var sheet = sheet_(getSpreadsheet_(), SHEET_NAMES.readings);
  var idx = matchingIndices(readTs_(sheet), from, to);
  if (idx.length > limit) throw apiFail_('RANGE_TOO_LARGE', 'hasil melebihi ' + limit + ' baris, persempit rentang atau pakai resolusi lebih kasar');
  var pairs = readRows_(sheet, indexRuns(idx), READING_COLUMNS.length).map(function (row) {
    return { reading: rowToReading(row), received_at: rowReceivedAt(row) };
  });
  pairs.sort(function (a, b) { return a.reading.ts - b.reading.ts; });
  return pairs;
}

function read1mRows_(from, to) {
  var sheet = sheet_(getSpreadsheet_(), SHEET_NAMES.readings_1m);
  var idx = matchingIndices(readTs_(sheet), from, to);
  var rows = readRows_(sheet, indexRuns(idx), READING_1M_COLUMNS.length).map(row1mToObj);
  rows.sort(function (a, b) { return a.ts - b.ts; });
  return rows;
}

function retentionMeta_(props, key, from, nowS) {
  var days = retentionDays_(props, key);
  var availableFrom = nowS - days * 86400;
  return { retention_days: days, available_from: availableFrom, truncated: from < availableFrom };
}

/** Hitung baris untuk range dan export. Hasil {resolution, from, to, bucketed, pairs|rows}. */
function loadRange_(params, nowS) {
  var rp = parseRangeParams(params, { required: true, nowS: nowS });
  if (rp.error) throw apiFail_('INVALID_PARAM', rp.error);
  var rs = parseResolutionParam(params);
  if (rs.error) throw apiFail_('INVALID_PARAM', rs.error);
  if (rp.to - rp.from > MAX_RANGE_S) throw apiFail_('RANGE_TOO_LARGE', 'rentang melebihi 90 hari');
  var res = resolveResolution(rs.value, rp.from, rp.to);
  var bucket = DOWNSAMPLE_BUCKET_S[res];
  var props = PropertiesService.getScriptProperties();
  if (!bucket) {
    var pairs = readReadingPairs_(rp.from, rp.to, MAX_RANGE_ROWS);
    return { resolution: 'raw', from: rp.from, to: rp.to, pairs: pairs, meta: retentionMeta_(props, 'RETENTION_RAW_DAYS', rp.from, nowS) };
  }
  var al = alignRange(rp.from, rp.to, bucket);
  if ((al.to - al.from) / bucket > MAX_RANGE_ROWS) throw apiFail_('RANGE_TOO_LARGE', 'hasil melebihi ' + MAX_RANGE_ROWS + ' baris, pakai resolusi lebih kasar');
  var rows = read1mRows_(al.from, al.to);
  // menit yang belum diagregasi trigger dihitung langsung dari data mentah
  var wm = numProp_(props, 'AGG_WATERMARK');
  var rawFrom = Math.max(al.from, wm === null ? 0 : wm);
  var rawTo = Math.min(al.to, Math.floor(nowS / 60) * 60);
  if (rawTo > rawFrom) {
    var have = {};
    rows.forEach(function (r) { have[r.ts] = true; });
    var raws = readReadingPairs_(rawFrom, rawTo, Infinity).map(function (p) { return p.reading; });
    buildMinuteRows(raws).forEach(function (m) { if (!have[m.ts]) rows.push(m); });
    rows.sort(function (a, b) { return a.ts - b.ts; });
  }
  if (bucket > 60) rows = rebucket(rows, bucket);
  if (rows.length > MAX_RANGE_ROWS) throw apiFail_('RANGE_TOO_LARGE', 'hasil melebihi ' + MAX_RANGE_ROWS + ' baris');
  return {
    resolution: res, from: al.from, to: al.to,
    rows: rows.map(function (r) { return pickCols_(r, READING_1M_COLUMNS); }),
    meta: retentionMeta_(props, 'RETENTION_1M_DAYS', al.from, nowS)
  };
}

function getRange_(params, nowS) {
  var r = loadRange_(params, nowS);
  var rows = r.pairs ? r.pairs.map(function (p) { return p.reading; }) : r.rows;
  return { data: { resolution: r.resolution, from: r.from, to: r.to, rows: rows }, meta: r.meta };
}

function readEvents_(from, to) {
  var sheet = sheet_(getSpreadsheet_(), SHEET_NAMES.events);
  var idx = matchingIndices(readTs_(sheet), from, to);
  return readRows_(sheet, indexRuns(idx), EVENT_COLUMNS.length).map(function (row) {
    var ev = rowToEvent(row);
    return { ev: ev, received_at: eventReceivedAt(row) };
  });
}

function getEvents_(params, nowS) {
  var rp = parseRangeParams(params, { required: false, defaultSpanS: 86400, nowS: nowS });
  if (rp.error) throw apiFail_('INVALID_PARAM', rp.error);
  var lim = parseLimitParam(params);
  if (lim.error) throw apiFail_('INVALID_PARAM', lim.error);
  if (rp.to - rp.from > MAX_RANGE_S) throw apiFail_('RANGE_TOO_LARGE', 'rentang melebihi 90 hari');
  var evs = stableSortDesc_(readEvents_(rp.from, rp.to).map(function (x) { return x.ev; }).reverse()).slice(0, lim.value);
  var props = PropertiesService.getScriptProperties();
  return { data: { from: rp.from, to: rp.to, events: evs }, meta: retentionMeta_(props, 'RETENTION_EVENTS_DAYS', rp.from, nowS) };
}

function getExportCsv_(params, nowS) {
  var kind = parseKindParam(params);
  if (kind.error) throw apiFail_('INVALID_PARAM', kind.error);
  if (kind.value === 'events') {
    var rp = parseRangeParams(params, { required: true, nowS: nowS });
    if (rp.error) throw apiFail_('INVALID_PARAM', rp.error);
    if (rp.to - rp.from > MAX_RANGE_S) throw apiFail_('RANGE_TOO_LARGE', 'rentang melebihi 90 hari');
    var list = readEvents_(rp.from, rp.to);
    if (list.length > MAX_RANGE_ROWS) throw apiFail_('RANGE_TOO_LARGE', 'hasil melebihi ' + MAX_RANGE_ROWS + ' baris');
    list.sort(function (a, b) { return a.ev.ts - b.ev.ts; });
    var lines = list.map(function (x) {
      return [x.ev.ts, x.ev.ts_wib, x.ev.type, x.ev.room, x.ev.severity, x.ev.detail, x.received_at];
    });
    return {
      data: { kind: 'events', filename: csvFilename('events', rp.from, rp.to), rows: lines.length, csv: buildCsv(EVENT_COLUMNS, lines) },
      meta: retentionMeta_(PropertiesService.getScriptProperties(), 'RETENTION_EVENTS_DAYS', rp.from, nowS)
    };
  }
  var r = loadRange_(params, nowS);
  var header, table;
  if (r.pairs) {
    header = READING_COLUMNS;
    table = r.pairs.map(function (p) {
      return READING_COLUMNS.map(function (c) { return c === 'received_at' ? p.received_at : p.reading[c]; });
    });
  } else {
    header = READING_1M_COLUMNS;
    table = r.rows.map(function (row) { return READING_1M_COLUMNS.map(function (c) { return row[c]; }); });
  }
  return {
    data: { kind: 'readings', filename: csvFilename('readings', r.from, r.to), rows: table.length, csv: buildCsv(header, table) },
    meta: r.meta
  };
}

// ---------- Agregasi 1 menit (trigger) ----------

function aggregateTrigger() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(MAINT_LOCK_WAIT_MS)) { console.warn('aggregateTrigger: lock tidak didapat'); return; }
  try { runAggregation_(nowS_()); } finally { lock.releaseLock(); }
}

function runAggregation_(nowS) {
  var ss = getSpreadsheet_();
  var R = sheet_(ss, SHEET_NAMES.readings);
  var M = sheet_(ss, SHEET_NAMES.readings_1m);
  var props = PropertiesService.getScriptProperties();
  ensureHeaders_(R, READING_COLUMNS);
  ensureHeaders_(M, READING_1M_COLUMNS);
  var tsCol = readTs_(R);
  if (!tsCol.length) return { minutes: 0 };

  var closedEnd = Math.floor((nowS - AGG_SETTLE_S) / 60) * 60;
  var wm = numProp_(props, 'AGG_WATERMARK');
  if (wm === null) {
    var mn = Infinity;
    for (var i = 0; i < tsCol.length; i++) if (typeof tsCol[i] === 'number' && tsCol[i] < mn) mn = tsCol[i];
    if (mn === Infinity) return { minutes: 0 };
    wm = Math.floor(mn / 60) * 60;
  }
  var total = 0;
  var dirty = numProp_(props, 'AGG_DIRTY_FROM');
  if (dirty !== null) {
    if (dirty < wm) {
      var dEnd = Math.min(dirty + AGG_MAX_MINUTES * 60, wm);
      total += aggregateWindow_(R, M, tsCol, dirty, dEnd);
      if (dEnd >= wm) props.deleteProperty('AGG_DIRTY_FROM');
      else props.setProperty('AGG_DIRTY_FROM', String(dEnd));
    } else props.deleteProperty('AGG_DIRTY_FROM');
  }
  if (wm < closedEnd) {
    var end = Math.min(wm + AGG_MAX_MINUTES * 60, closedEnd);
    total += aggregateWindow_(R, M, tsCol, wm, end);
    wm = end;
  }
  props.setProperty('AGG_WATERMARK', String(wm));
  return { minutes: total, watermark: wm };
}

/** Hitung menit di [from, to) dan upsert ke readings_1m (idempoten: menit yang sudah ada ditimpa). */
function aggregateWindow_(R, M, tsCol, from, to) {
  var idx = matchingIndices(tsCol, from, to);
  if (!idx.length) return 0;
  var readings = readRows_(R, indexRuns(idx), READING_COLUMNS.length).map(rowToReading);
  var rows = buildMinuteRows(readings);
  var pos = {};
  readTs_(M).forEach(function (t, i) { if (typeof t === 'number') pos[t] = i + 2; });
  var append = [];
  rows.forEach(function (o) {
    var row = obj1mToRow(o);
    row[1] = sanitizeCell(row[1]);
    if (pos[o.ts]) M.getRange(pos[o.ts], 1, 1, READING_1M_COLUMNS.length).setValues([row]);
    else append.push(row);
  });
  appendRows_(M, append, READINGS_1M_TEXT_COLS);
  return rows.length;
}

// ---------- Retensi (trigger harian) ----------

function retentionTrigger() { return runRetention_(nowS_()); }

function runRetention_(nowS) {
  var props = PropertiesService.getScriptProperties();
  var started = Date.now();
  var plan = [
    [SHEET_NAMES.readings, nowS - retentionDays_(props, 'RETENTION_RAW_DAYS') * 86400],
    [SHEET_NAMES.readings_1m, nowS - retentionDays_(props, 'RETENTION_1M_DAYS') * 86400],
    [SHEET_NAMES.events, nowS - retentionDays_(props, 'RETENTION_EVENTS_DAYS') * 86400]
  ];
  var deleted = {};
  plan.forEach(function (p) { deleted[p[0]] = purgeSheet_(p[0], p[1], started); });
  var cells = countCells_(getSpreadsheet_());
  props.setProperty('CELL_COUNT', String(cells));
  if (cells > CELL_WARN_THRESHOLD) console.warn('Jumlah sel ' + cells + ' mendekati batas ' + CELL_LIMIT + ', turunkan retensi');
  return { deleted: deleted, cells: cells };
}

/** Hapus baris awal yang ts-nya di bawah cutoff, per potongan, dengan lock per potongan. */
function purgeSheet_(name, cutoff, started) {
  var total = 0;
  for (var round = 0; round < 50; round++) {
    if (Date.now() - started > MAINT_TIME_BUDGET_MS) break;
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(MAINT_LOCK_WAIT_MS)) break;
    var n = 0;
    try {
      var sheet = sheet_(getSpreadsheet_(), name);
      n = Math.min(countLeadingBelow(readTs_(sheet), cutoff), DELETE_CHUNK);
      if (n > 0) deleteRowsSafe_(sheet, 2, n);
    } finally { lock.releaseLock(); }
    if (n === 0) break;
    total += n;
  }
  return total;
}

function countCells_(ss) {
  var total = 0;
  ss.getSheets().forEach(function (s) { total += s.getMaxRows() * s.getMaxColumns(); });
  return total;
}

// ---------- Setup ----------

function prepareSheet_(ss, name, header, textCols) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var n = header.length;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  if (sh.getMaxColumns() > n) sh.deleteColumns(n + 1, sh.getMaxColumns() - n);
  if (sh.getLastRow() <= 1 && sh.getMaxRows() > 2) sh.deleteRows(3, sh.getMaxRows() - 2);
  textCols.forEach(function (c) { sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@'); });
  sh.getRange(1, 1, 1, n).setValues([header]);
  sh.setFrozenRows(1);
  return sh;
}

function installTriggers_() {
  var handlers = ['aggregateTrigger', 'retentionTrigger'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (handlers.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('aggregateTrigger').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('retentionTrigger').timeBased().everyDays(1).atHour(3).create();
}

/** Jalankan sekali dari editor (aman diulang): zona waktu, sheet, header, format, trigger. */
function setup() {
  var ss = getSpreadsheet_();
  ss.setSpreadsheetTimeZone('Asia/Jakarta');
  prepareSheet_(ss, SHEET_NAMES.readings, READING_COLUMNS, READINGS_TEXT_COLS);
  prepareSheet_(ss, SHEET_NAMES.readings_1m, READING_1M_COLUMNS, READINGS_1M_TEXT_COLS);
  prepareSheet_(ss, SHEET_NAMES.events, EVENT_COLUMNS, EVENTS_TEXT_COLS);
  ss.getSheets().forEach(function (s) {
    var n = s.getName();
    if ((n === 'Sheet1' || n === 'Lembar1') && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s);
  });
  installTriggers_();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_TOKENS')) console.warn('Script Property API_TOKENS belum diisi (jalankan generateToken, lalu isi API_TOKENS)');
  var cells = countCells_(ss);
  props.setProperty('CELL_COUNT', String(cells));
  return { cells: cells };
}

/** Cetak token acak 64 karakter heksadesimal ke log. Salin ke Script Property API_TOKENS. */
function generateToken() {
  var t = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  console.log(t);
  return t;
}
