/**
 * Code.gs: Apps Script entry points for the energy monitor (contract v1, docs/data-contract.md).
 *
 * Pure logic lives in Lib.gs (same global scope in Apps Script). This file only talks to
 * SpreadsheetApp, CacheService, PropertiesService, LockService, ContentService and ScriptApp.
 *
 * Script Properties:
 *   API_TOKENS          required, comma separated tokens (see README, rotation)
 *   SPREADSHEET_ID      optional, only for a standalone script (not bound to the Sheet)
 *   RAW_RETENTION_DAYS  optional, default 3
 *   AGG_RETENTION_DAYS  optional, default 120 (older readings_1m rows move to monthly archives)
 *   AGG_WATERMARK       managed by the script: minutes with bucket_ts < value are in readings_1m
 *   ARCHIVE_1M_YYYY_MM  managed by the script: archive spreadsheet id per month
 *   dd|...              managed by the script: dedup state per (kind, device_id, boot_id)
 */

var LOCK_WAIT_MS = 10000;
var MAINT_LOCK_WAIT_MS = 30000;
var TOKEN_CACHE_S = 60;
var WATERMARK_CACHE_S = 300;
var CACHE_CHUNK_CHARS = 90000;
var CACHE_MAX_CHUNKS = 20;
var ROW_GROW_CHUNK = 2000;
var LATEST_FIRST_CHUNK = 300;
var AGG_MAX_MINUTES_PER_WINDOW = 360;
var MAINT_TIME_BUDGET_MS = 60 * 1000;
var CELL_WARN_THRESHOLD = 9000000;
var DEFAULT_RAW_RETENTION_DAYS = 3;
var DEFAULT_AGG_RETENTION_DAYS = 120;

var CACHE_TTL = { latest: 5, events: 10, rangeFine: 30, rangeCoarse: 300 };

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

function doPost(e) {
  return jsonOutput_(handlePost_(e));
}

function doGet(e) {
  return jsonOutput_(handleGet_(e));
}

function nowS_() {
  return Math.floor(Date.now() / 1000);
}

function jsonOutput_(payload) {
  var text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
}

function internalError_(err, nowS) {
  console.error('INTERNAL: ' + (err && err.message ? err.message : String(err)));
  return errorEnvelope('INTERNAL', 'terjadi kesalahan internal', nowS);
}

// ---------------------------------------------------------------------------
// doPost
// ---------------------------------------------------------------------------

function handlePost_(e) {
  var now = nowS_();
  try {
    var contents = e && e.postData ? e.postData.contents : null;
    var parsed = parseJsonBody(contents);
    if (!parsed.ok) return errorEnvelope(parsed.code, parsed.message, now);
    var body = parsed.body;

    if (!tokenMatches(body.token, getTokenList_())) {
      return errorEnvelope('UNAUTHORIZED', 'token tidak ada atau salah', now);
    }
    var shapeErr = checkPostShape(body);
    if (shapeErr) return errorEnvelope(shapeErr.code, shapeErr.message, now);

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(LOCK_WAIT_MS)) {
      return errorEnvelope('LOCK_TIMEOUT', 'tidak dapat lock dalam 10 detik', now);
    }
    var plan;
    try {
      // Dedup state is read inside the lock so concurrent requests see each other's writes.
      var store = PropertiesService.getScriptProperties();
      var props = store.getProperties();
      plan = planPost(body, now, props);
      var ss = getSpreadsheet_();
      if (plan.readingRows.length) appendRows_(requireSheet_(ss, SHEET_READINGS), plan.readingRows, READINGS_TEXT_COLS);
      if (plan.eventRows.length) appendRows_(requireSheet_(ss, SHEET_EVENTS), plan.eventRows, EVENTS_TEXT_COLS);
      if (plan.readingRows.length || plan.eventRows.length) SpreadsheetApp.flush();
      // Saved after the rows; failures are logged only, so the batch is not retried (T-02).
      if (Object.keys(plan.dedupUpdates).length) saveDedupState_(store, props, plan.dedupUpdates, now);
      // Bumped inside the lock so concurrent posts never compute the same generation.
      if (plan.result.readings.accepted) bumpGeneration_('r');
      if (plan.result.events.accepted) bumpGeneration_('e');
    } finally {
      lock.releaseLock();
    }
    return successEnvelope(plan.result, now, false);
  } catch (err) {
    return internalError_(err, now);
  }
}

/**
 * Rows are already stored when this runs. Returning INTERNAL here would make the bridge resend
 * the batch and write it again on every retry, so errors are logged and the request still succeeds.
 * Trims the oldest streams first when near the cap, so the Properties quota is not exhausted.
 */
function saveDedupState_(store, props, updates, nowS) {
  try {
    var drop = dedupKeysToPruneOnPost(props, updates, nowS, DEDUP_POST_PRUNE_AT, DEDUP_POST_PRUNE_TO, DEDUP_POST_PRUNE_MAX);
    for (var i = 0; i < drop.length; i++) store.deleteProperty(drop[i]);
    if (drop.length) console.warn('dedup: ' + drop.length + ' aliran tertua dipangkas di doPost');
  } catch (err) {
    console.error('dedup prune gagal: ' + (err && err.message ? err.message : String(err)));
  }
  try {
    store.setProperties(updates, false);
  } catch (err) {
    console.error('dedup state gagal disimpan, baris sudah tertulis: ' + (err && err.message ? err.message : String(err)));
  }
}

/** Appends rows with one setValues call, growing the grid first if needed. */
function appendRows_(sheet, rows, textCols) {
  var start = sheet.getLastRow() + 1;
  var needed = start + rows.length - 1;
  var maxRows = sheet.getMaxRows();
  if (needed > maxRows) {
    var grow = Math.max(needed - maxRows, ROW_GROW_CHUNK);
    sheet.insertRowsAfter(maxRows, grow);
    formatRows_(sheet, maxRows + 1, grow, textCols);
  }
  sheet.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}

/** Plain text for text columns and a readable format for column B (time). */
function formatRows_(sheet, startRow, numRows, textCols) {
  for (var i = 0; i < textCols.length; i++) {
    sheet.getRange(startRow, textCols[i], numRows, 1).setNumberFormat('@');
  }
  sheet.getRange(startRow, 2, numRows, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
}

// ---------------------------------------------------------------------------
// doGet
// ---------------------------------------------------------------------------

function handleGet_(e) {
  var now = nowS_();
  try {
    var params = (e && e.parameter) || {};
    if (!tokenMatches(params.token, getTokenList_())) {
      return errorEnvelope('UNAUTHORIZED', 'token tidak ada atau salah', now);
    }
    var action = params.action;
    var handlers = { latest: getLatest_, range: getRange_, events: getEvents_, export_csv: getExportCsv_ };
    if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, action)) {
      return errorEnvelope('INVALID_ACTION', 'action tidak dikenal atau tidak ada', now);
    }
    var handler = handlers[action];
    var device = parseDeviceParam(params);
    if (device.error) return errorEnvelope('INVALID_PARAM', device.error, now);
    var res = handler(params, device.value, now);
    if (res.error) return errorEnvelope('INVALID_PARAM', res.error, now);
    if (res.dataJson !== undefined) return successJsonFromDataJson(res.dataJson, now, res.cached);
    return successEnvelope(res.data, now, false);
  } catch (err) {
    if (err && err.apiCode) return errorEnvelope(err.apiCode, err.message, now);
    return internalError_(err, now);
  }
}

function getLatest_(params, deviceId, now) {
  var key = cacheKeyFor('latest', [generation_('r'), deviceId]);
  return cachedData_(key, CACHE_TTL.latest, function () {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_READINGS);
    var row = sheet ? findLatestRow_(sheet, deviceId) : null;
    return row ? { reading: rowToTelemetry(row), received_at: cellNum(row[22]) } : { reading: null, received_at: null };
  });
}

function getRange_(params, deviceParam, now) {
  // Validate before touching the cache so bad params never get cached.
  var r = parseRangeParams(params, now, 3600);
  if (r.error) return { error: r.error };
  checkPointBudget_(r, MAX_RANGE_POINTS);
  var ttl = r.bucket_s === 0 || r.bucket_s === 60 ? CACHE_TTL.rangeFine : CACHE_TTL.rangeCoarse;
  // Keyed on the raw params: a missing "to" means "now", which is fine to reuse for ttl seconds.
  var key = cacheKeyFor('range', [deviceParam, params.from, params.to, params.downsample]);
  return cachedData_(key, ttl, function () {
    var deviceId = deviceParam || latestDeviceId_();
    var data = {
      device_id: deviceId,
      from: r.from,
      to: r.to,
      downsample: r.downsample,
      bucket_s: r.bucket_s,
      points: deviceId ? loadPoints_(deviceId, r, MAX_RANGE_POINTS) : []
    };
    var ret = getRetentionDays_();
    var avail = availableFrom(now, r.bucket_s === 0 ? ret.raw : ret.agg);
    if (r.from < avail) data.available_from = avail;
    return data;
  });
}

function getEvents_(params, deviceId, now) {
  var q = parseEventsParams(params);
  if (q.error) return { error: q.error };
  var key = cacheKeyFor('events', [generation_('e'), deviceId, q.from, q.to, q.types ? q.types.join(',') : '', q.limit]);
  return cachedData_(key, CACHE_TTL.events, function () {
    var all = filterEvents(readAllEvents_(), { from: q.from, to: q.to, types: q.types, deviceId: deviceId });
    return pageEvents(all, q.limit);
  });
}

function getExportCsv_(params, deviceParam, now) {
  var kind = parseExportKind(params);
  if (kind.error) return { error: kind.error };
  var csv;
  var rows;
  var deviceId;
  var r;
  if (kind.value === 'readings') {
    r = parseRangeParams(params, now, 86400);
    if (r.error) return { error: r.error };
    deviceId = deviceParam || latestDeviceId_();
    checkPointBudget_(r, MAX_EXPORT_ROWS);
    var points = deviceId ? loadPoints_(deviceId, r, MAX_EXPORT_ROWS) : [];
    rows = points.length;
    csv = buildCsv(CSV_READINGS_HEADER, points.map(function (p) { return pointToCsvRow(p, deviceId); }));
  } else {
    // Events: downsample is ignored and from/to are not aligned; no device_id means all devices.
    var evParams = {};
    Object.keys(params).forEach(function (k) { if (k !== 'downsample') evParams[k] = params[k]; });
    var er = parseRangeParams(evParams, now, 86400);
    if (er.error) return { error: er.error };
    r = { from: er.requested_from, to: er.requested_to };
    deviceId = deviceParam;
    var types = parseTypesParam(params);
    if (types.error) return { error: types.error };
    var events = filterEvents(readAllEvents_(), { from: r.from, to: r.to, types: types.value, deviceId: deviceId });
    if (events.length > MAX_EXPORT_ROWS) throw apiError('RANGE_TOO_LARGE', 'lebih dari ' + MAX_EXPORT_ROWS + ' baris');
    events.reverse(); // ascending ts for CSV
    rows = events.length;
    csv = buildCsv(CSV_EVENTS_HEADER, events.map(eventToCsvRow));
  }
  return {
    data: {
      filename: csvFilename(kind.value, deviceId, r.from, r.to),
      content_type: 'text/csv',
      rows: rows,
      csv: csv
    }
  };
}

function checkPointBudget_(r, maxPoints) {
  if (r.bucket_s > 0 && bucketCount(r.from, r.to, r.bucket_s) > maxPoints) {
    throw apiError('RANGE_TOO_LARGE', 'jumlah titik melebihi ' + maxPoints + ', perkecil rentang atau perbesar downsample');
  }
}

// ---------------------------------------------------------------------------
// Sheet reads
// ---------------------------------------------------------------------------

function getSpreadsheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('Spreadsheet tidak ditemukan: bind script ke Sheet atau isi SPREADSHEET_ID');
  return SpreadsheetApp.openById(id);
}

function requireSheet_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) throw new Error('Sheet ' + name + ' tidak ada, jalankan setup()');
  return sheet;
}

/** Latest reading row for device (null = any). Scans upward in growing chunks. */
function findLatestRow_(sheet, deviceId) {
  var bottom = sheet.getLastRow();
  var chunk = LATEST_FIRST_CHUNK;
  while (bottom >= 2) {
    var top = Math.max(2, bottom - chunk + 1);
    var rows = sheet.getRange(top, 1, bottom - top + 1, READINGS_HEADER.length).getValues();
    var best = pickLatestRow(rows, deviceId);
    if (best) return best;
    bottom = top - 1;
    chunk *= 4;
  }
  return null;
}

/** device_id of the most recent reading, falling back to readings_1m. null when no data. */
function latestDeviceId_() {
  var ss = getSpreadsheet_();
  var names = [SHEET_READINGS, SHEET_READINGS_1M];
  for (var i = 0; i < names.length; i++) {
    var sheet = ss.getSheetByName(names[i]);
    if (!sheet || sheet.getLastRow() < 2) continue;
    if (names[i] === SHEET_READINGS) {
      var row = findLatestRow_(sheet, null);
      if (row) return cellText(row[2]);
    } else {
      return cellText(sheet.getRange(sheet.getLastRow(), 3).getValue());
    }
  }
  return null;
}

/**
 * Raw telemetry from `readings` with ts in [fromTs, toTs). Reads the ts and device columns first,
 * then only the matching row runs. limit: throw RANGE_TOO_LARGE above this many readings.
 */
function readRawReadings_(fromTs, toTs, deviceId, limit) {
  var sheet = getSpreadsheet_().getSheetByName(SHEET_READINGS);
  if (!sheet) return [];
  var n = sheet.getLastRow() - 1;
  if (n < 1) return [];
  var tsCol = sheet.getRange(2, 1, n, 1).getValues();
  var devCol = deviceId ? sheet.getRange(2, 3, n, 1).getValues() : null;
  var idx = matchingRowIndices(tsCol, devCol, fromTs, toTs, deviceId);
  if (limit && idx.length > limit) {
    throw apiError('RANGE_TOO_LARGE', 'jumlah reading melebihi ' + limit + ', perkecil rentang atau pakai downsample');
  }
  if (!idx.length) return [];
  var runs = indexRuns(idx);
  if (runs.length > 50) runs = [{ start: idx[0], length: idx[idx.length - 1] - idx[0] + 1 }];
  var out = [];
  runs.forEach(function (run) {
    var values = sheet.getRange(run.start + 2, 1, run.length, READINGS_HEADER.length).getValues();
    values.forEach(function (row) {
      var ts = cellNum(row[0]);
      if (ts === null || ts < fromTs || ts >= toTs) return;
      if (deviceId && cellText(row[2]) !== deviceId) return;
      out.push(rowToTelemetry(row));
    });
  });
  return out;
}

/** readings_1m points for device with bucket_ts in [fromTs, toTs). The sheet is sorted by bucket_ts. */
function read1mPoints_(fromTs, toTs, deviceId) {
  var sheet = getSpreadsheet_().getSheetByName(SHEET_READINGS_1M);
  if (!sheet || fromTs >= toTs) return [];
  var n = sheet.getLastRow() - 1;
  if (n < 1) return [];
  var getAt = function (i) { return cellNum(sheet.getRange(i + 2, 1).getValue()); };
  var lo = lowerBound(n, getAt, fromTs);
  var hi = lowerBound(n, getAt, toTs);
  if (hi <= lo) return [];
  var values = sheet.getRange(lo + 2, 1, hi - lo, READINGS_1M_HEADER.length).getValues();
  var out = [];
  values.forEach(function (row) {
    if (cellText(row[2]) === deviceId) out.push(row1mToPoint(row));
  });
  return out;
}

/** Points for range/export. Bucketed data = readings_1m below the watermark plus raw readings above it. */
function loadPoints_(deviceId, r, limit) {
  if (r.bucket_s === 0) return buildRawPoints(readRawReadings_(r.from, r.to, deviceId, limit));
  var wm = getWatermark_();
  var minutePoints = read1mPoints_(r.from, Math.min(r.to, wm), deviceId);
  var raw = readRawReadings_(Math.max(r.from, wm), r.to, deviceId, 0);
  return buildBucketPoints(minutePoints, raw, r.bucket_s);
}

function readAllEvents_() {
  var sheet = getSpreadsheet_().getSheetByName(SHEET_EVENTS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, EVENTS_HEADER.length).getValues()
    .filter(function (row) { return cellNum(row[0]) !== null; })
    .map(rowToStoredEvent);
}

// ---------------------------------------------------------------------------
// Config and cache
// ---------------------------------------------------------------------------

/** API_TOKENS, cached briefly to save Properties quota. Run clearConfigCache() after rotation. */
function getTokenList_() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get('cfg|tokens');
  if (cached !== null) return cached;
  var raw = PropertiesService.getScriptProperties().getProperty('API_TOKENS') || '';
  if (raw) cache.put('cfg|tokens', raw, TOKEN_CACHE_S);
  return raw;
}

/** Safe to cache: the watermark only grows, and a stale lower value just reads more raw rows. */
function getWatermark_() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get('cfg|wm');
  if (cached !== null) return Number(cached);
  var wm = Number(PropertiesService.getScriptProperties().getProperty('AGG_WATERMARK') || 0);
  cache.put('cfg|wm', String(wm), WATERMARK_CACHE_S);
  return wm;
}

/** RAW_RETENTION_DAYS and AGG_RETENTION_DAYS (defaults 3 and 120), cached like the watermark. */
function getRetentionDays_() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get('cfg|ret');
  if (cached !== null) return JSON.parse(cached);
  var store = PropertiesService.getScriptProperties();
  var ret = {
    raw: Number(store.getProperty('RAW_RETENTION_DAYS') || DEFAULT_RAW_RETENTION_DAYS),
    agg: Number(store.getProperty('AGG_RETENTION_DAYS') || DEFAULT_AGG_RETENTION_DAYS)
  };
  cache.put('cfg|ret', JSON.stringify(ret), WATERMARK_CACHE_S);
  return ret;
}

function clearConfigCache() {
  CacheService.getScriptCache().removeAll(['cfg|tokens', 'cfg|wm', 'cfg|ret']);
}

function generation_(name) {
  return CacheService.getScriptCache().get('gen|' + name) || '0';
}

function bumpGeneration_(name) {
  try {
    var cache = CacheService.getScriptCache();
    cache.put('gen|' + name, nextGeneration(cache.get('gen|' + name), Date.now()), 21600);
  } catch (err) {
    console.warn('bumpGeneration_ gagal: ' + err.message);
  }
}

function hashKey_(key) {
  if (key.length <= 200) return key;
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, key, Utilities.Charset.UTF_8);
  return 'h|' + bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/**
 * Returns { dataJson, cached }. Values over 100 KB are split into chunks; responses over
 * CACHE_MAX_CHUNKS chunks are not cached. Cache failures never fail the request.
 */
function cachedData_(rawKey, ttlS, producer) {
  var cache = CacheService.getScriptCache();
  var key = hashKey_(rawKey);
  try {
    var head = cache.get(key);
    if (head !== null) {
      if (head.charAt(0) === 'J') return { dataJson: head.slice(1), cached: true };
      var count = parseInt(head.slice(1), 10);
      var keys = [];
      for (var i = 0; i < count; i++) keys.push(key + '|' + i);
      var parts = cache.getAll(keys);
      var joined = '';
      var complete = true;
      for (var j = 0; j < keys.length; j++) {
        if (typeof parts[keys[j]] !== 'string') { complete = false; break; }
        joined += parts[keys[j]];
      }
      if (complete) return { dataJson: joined, cached: true };
    }
  } catch (err) {
    console.warn('cache get gagal: ' + err.message);
  }
  var dataJson = JSON.stringify(producer());
  try {
    if (dataJson.length <= CACHE_CHUNK_CHARS) {
      cache.put(key, 'J' + dataJson, ttlS);
    } else {
      var chunks = splitString(dataJson, CACHE_CHUNK_CHARS);
      if (chunks.length <= CACHE_MAX_CHUNKS) {
        var obj = {};
        chunks.forEach(function (c, idx) { obj[key + '|' + idx] = c; });
        cache.putAll(obj, ttlS);
        cache.put(key, 'C' + chunks.length, ttlS);
      }
    }
  } catch (err2) {
    console.warn('cache put gagal: ' + err2.message);
  }
  return { dataJson: dataJson, cached: false };
}

// ---------------------------------------------------------------------------
// Maintenance: aggregation (every 15 min) and retention (daily)
// ---------------------------------------------------------------------------

// True while a maintenance job holds the script lock itself (standalone script without document lock).
var maintHoldsScriptLock_ = false;

/** Lock for maintenance jobs, separate from the write lock so doPost is not blocked while reading. */
function maintenanceLock_() {
  var doc = LockService.getDocumentLock();
  maintHoldsScriptLock_ = !doc;
  return doc || LockService.getScriptLock();
}

function aggregateTrigger() {
  var lock = maintenanceLock_();
  if (!lock.tryLock(MAINT_LOCK_WAIT_MS)) {
    console.warn('aggregateTrigger: maintenance lock sibuk, dilewati');
    return;
  }
  try {
    runAggregation_(Date.now() + MAINT_TIME_BUDGET_MS);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Aggregates settled minutes from readings into readings_1m, window by window, until caught up
 * or the time budget runs out. Must be called with the maintenance lock held.
 */
function runAggregation_(deadlineMs) {
  var ss = getSpreadsheet_();
  var raw = requireSheet_(ss, SHEET_READINGS);
  var agg = requireSheet_(ss, SHEET_READINGS_1M);
  var store = PropertiesService.getScriptProperties();
  var now = nowS_();
  var wmRaw = store.getProperty('AGG_WATERMARK');
  var n = raw.getLastRow() - 1;
  var tsCol = n > 0 ? raw.getRange(2, 1, n, 1).getValues() : [];
  var wm;
  if (wmRaw) {
    wm = Number(wmRaw);
  } else {
    var first = minTs(tsCol);
    wm = first === null ? Math.floor((now - AGG_SETTLE_S) / 60) * 60 : Math.floor(first / 60) * 60;
    store.setProperty('AGG_WATERMARK', String(wm));
  }
  var windows = 0;
  var written = 0;
  var win;
  while ((win = aggregationWindow(wm, now, AGG_MAX_MINUTES_PER_WINDOW)) && Date.now() < deadlineMs) {
    var idx = matchingRowIndices(tsCol, null, win.from, win.to, null);
    var readings = [];
    indexRuns(idx).forEach(function (run) {
      raw.getRange(run.start + 2, 1, run.length, READINGS_HEADER.length).getValues().forEach(function (row) {
        readings.push(rowToTelemetry(row));
      });
    });
    var rows = buildMinuteRows(readings, win.from, win.to);
    if (rows.length) appendRows_(agg, rows, READINGS_1M_TEXT_COLS);
    SpreadsheetApp.flush();
    wm = win.to;
    store.setProperty('AGG_WATERMARK', String(wm));
    windows++;
    written += rows.length;
  }
  CacheService.getScriptCache().remove('cfg|wm');
  console.log('aggregation: ' + windows + ' jendela, ' + written + ' baris readings_1m, watermark ' + wm);
  return { windows: windows, rows: written, watermark: wm };
}

function retentionTrigger() {
  var lock = maintenanceLock_();
  if (!lock.tryLock(MAINT_LOCK_WAIT_MS)) {
    console.warn('retentionTrigger: maintenance lock sibuk, dilewati');
    return;
  }
  try {
    var deadline = Date.now() + 4 * 60 * 1000;
    runAggregation_(Date.now() + MAINT_TIME_BUDGET_MS);
    runRetention_(deadline);
  } finally {
    lock.releaseLock();
  }
}

/** Deletes aggregated raw rows older than RAW_RETENTION_DAYS, archives old readings_1m, prunes dedup state. */
function runRetention_(deadlineMs) {
  var ss = getSpreadsheet_();
  var store = PropertiesService.getScriptProperties();
  var props = store.getProperties();
  var now = nowS_();
  var rawDays = Number(props.RAW_RETENTION_DAYS || DEFAULT_RAW_RETENTION_DAYS);
  var aggDays = Number(props.AGG_RETENTION_DAYS || DEFAULT_AGG_RETENTION_DAYS);
  var wm = Number(props.AGG_WATERMARK || 0);
  var report = { rawDeleted: 0, archived: 0, dedupPruned: 0 };

  // Raw rows are deleted only once their minute is in readings_1m (ts < watermark).
  var raw = requireSheet_(ss, SHEET_READINGS);
  var cutoff = Math.min(now - rawDays * 86400, wm);
  var n = raw.getLastRow() - 1;
  if (n > 0) {
    var k = countLeadingBelow(raw.getRange(2, 1, n, 1).getValues(), cutoff);
    if (k > 0) {
      withWriteLock_(function () { deleteDataRows_(raw, k, READINGS_TEXT_COLS); });
      report.rawDeleted = k;
    }
  }

  if (Date.now() < deadlineMs) report.archived = archiveReadings1m_(ss, store, now - aggDays * 86400);

  var drop = dedupKeysToPrune(props, now, DEDUP_STREAM_MAX_AGE_S, DEDUP_MAX_STREAMS);
  drop.forEach(function (key) { store.deleteProperty(key); });
  report.dedupPruned = drop.length;

  var cells = countCells_(ss);
  report.cells = cells;
  if (cells > CELL_WARN_THRESHOLD) {
    console.warn('Spreadsheet memakai ' + cells + ' sel (batas 10.000.000). Kurangi RAW_RETENTION_DAYS atau AGG_RETENTION_DAYS.');
  }
  console.log('retention: ' + JSON.stringify(report));
  return report;
}

/** Deletes rows while holding the write lock so doPost never appends during a row shift. */
function withWriteLock_(fn) {
  if (maintHoldsScriptLock_) {
    fn();
    SpreadsheetApp.flush();
    return;
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(MAINT_LOCK_WAIT_MS)) throw new Error('write lock sibuk');
  try {
    fn();
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/** Moves readings_1m rows with bucket_ts < cutoff into one archive spreadsheet per month. */
function archiveReadings1m_(ss, store, cutoff) {
  var agg = requireSheet_(ss, SHEET_READINGS_1M);
  var n = agg.getLastRow() - 1;
  if (n < 1) return 0;
  var k = lowerBound(n, function (i) { return cellNum(agg.getRange(i + 2, 1).getValue()); }, cutoff);
  if (k === 0) return 0;
  var rows = agg.getRange(2, 1, k, READINGS_1M_HEADER.length).getValues();
  var byMonth = {};
  rows.forEach(function (row) {
    var m = monthKeyUtc(cellNum(row[0]));
    (byMonth[m] = byMonth[m] || []).push(row);
  });
  Object.keys(byMonth).sort().forEach(function (month) {
    var sheet = archiveSheet_(store, month);
    appendRows_(sheet, byMonth[month].map(sanitizeRow), READINGS_1M_TEXT_COLS);
  });
  SpreadsheetApp.flush();
  // readings_1m is only written by maintenance, which holds the maintenance lock already.
  deleteDataRows_(agg, k, READINGS_1M_TEXT_COLS);
  return k;
}

/** Deletes k data rows below the header. Sheets refuses to delete every non-frozen row, so keep one. */
function deleteDataRows_(sheet, k, textCols) {
  var maxRows = sheet.getMaxRows();
  if (k >= maxRows - 1) {
    sheet.insertRowsAfter(maxRows, 1);
    formatRows_(sheet, maxRows + 1, 1, textCols);
  }
  sheet.deleteRows(2, k);
}

function archiveSheet_(store, month) {
  var prop = 'ARCHIVE_1M_' + month;
  var id = store.getProperty(prop);
  var ss = id ? SpreadsheetApp.openById(id) : null;
  if (!ss) {
    ss = SpreadsheetApp.create('energy-monitor-archive-readings_1m-' + month.replace('_', '-'));
    store.setProperty(prop, ss.getId());
  }
  var sheet = ss.getSheetByName(SHEET_READINGS_1M);
  if (!sheet) sheet = prepareSheet_(ss, SHEET_READINGS_1M, READINGS_1M_HEADER, READINGS_1M_TEXT_COLS);
  return sheet;
}

function countCells_(ss) {
  return ss.getSheets().reduce(function (sum, sh) { return sum + sh.getMaxRows() * sh.getMaxColumns(); }, 0);
}

// ---------------------------------------------------------------------------
// Setup (run once from the editor)
// ---------------------------------------------------------------------------

/** Creates the sheets with headers and formats, and installs the time triggers. Idempotent. */
function setup() {
  var ss = getSpreadsheet_();
  ss.setSpreadsheetTimeZone('Asia/Jakarta');
  prepareSheet_(ss, SHEET_READINGS, READINGS_HEADER, READINGS_TEXT_COLS);
  prepareSheet_(ss, SHEET_READINGS_1M, READINGS_1M_HEADER, READINGS_1M_TEXT_COLS);
  prepareSheet_(ss, SHEET_EVENTS, EVENTS_HEADER, EVENTS_TEXT_COLS);
  // Remove the default empty sheet, it only costs cells.
  ss.getSheets().forEach(function (sh) {
    var name = sh.getName();
    if ([SHEET_READINGS, SHEET_READINGS_1M, SHEET_EVENTS].indexOf(name) < 0 && sh.getLastRow() === 0) {
      ss.deleteSheet(sh);
    }
  });
  installTriggers_();
  console.log('setup selesai');
}

function prepareSheet_(ss, name, header, textCols) {
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  sheet.getRange(1, 1, 1, header.length).setValues([header]);
  sheet.setFrozenRows(1);
  var extraCols = sheet.getMaxColumns() - header.length;
  if (extraCols > 0) sheet.deleteColumns(header.length + 1, extraCols);
  if (sheet.getMaxRows() > 1) formatRows_(sheet, 2, sheet.getMaxRows() - 1, textCols);
  return sheet;
}

function installTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === 'aggregateTrigger' || fn === 'retentionTrigger') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('aggregateTrigger').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('retentionTrigger').timeBased().everyDays(1).atHour(3).create();
}
