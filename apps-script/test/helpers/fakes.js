// In-memory fakes of the Apps Script services used by Code.gs. Only what Code.gs calls.
'use strict';
const crypto = require('node:crypto');

class FakeRange {
  constructor(sheet, row, col, numRows, numCols) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.numRows = numRows;
    this.numCols = numCols;
  }
  checkBounds() {
    const s = this.sheet;
    if (this.row < 1 || this.col < 1 || this.numRows < 1 || this.numCols < 1 ||
        this.row + this.numRows - 1 > s.maxRows || this.col + this.numCols - 1 > s.maxCols) {
      throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    }
  }
  getValues() {
    this.checkBounds();
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const src = this.sheet.cells[this.row - 1 + r] || [];
      const line = [];
      for (let c = 0; c < this.numCols; c++) {
        const v = src[this.col - 1 + c];
        line.push(v === undefined ? '' : v);
      }
      out.push(line);
    }
    return out;
  }
  getValue() {
    return this.getValues()[0][0];
  }
  setValues(values) {
    this.checkBounds();
    if (values.length !== this.numRows || values.some((r) => r.length !== this.numCols)) {
      throw new Error('The number of rows or columns in the data does not match the range.');
    }
    this.sheet.setValuesCalls++;
    for (let r = 0; r < this.numRows; r++) {
      const idx = this.row - 1 + r;
      const line = this.sheet.cells[idx] || (this.sheet.cells[idx] = []);
      for (let c = 0; c < this.numCols; c++) {
        const v = values[r][c];
        if (typeof v === 'string' && /^=/.test(v)) this.sheet.formulas++;
        line[this.col - 1 + c] = v;
      }
    }
    return this;
  }
  setNumberFormat() {
    return this;
  }
}

class FakeSheet {
  constructor(name) {
    this.name = name;
    this.cells = [];
    this.maxRows = 1000;
    this.maxCols = 26;
    this.setValuesCalls = 0;
    this.formulas = 0;
  }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.cells.length - 1; i >= 0; i--) {
      const row = this.cells[i];
      if (row && row.some((v) => v !== '' && v !== undefined && v !== null)) return i + 1;
    }
    return 0;
  }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  getRange(row, col, numRows = 1, numCols = 1) { return new FakeRange(this, row, col, numRows, numCols); }
  insertRowsAfter(after, n) {
    if (after < this.cells.length) this.cells.splice(after, 0, ...Array.from({ length: n }, () => []));
    this.maxRows += n;
  }
  deleteRows(start, n) {
    if (n >= this.maxRows - 1) throw new Error('You cannot delete all the rows on the sheet.');
    this.cells.splice(start - 1, n);
    this.maxRows -= n;
  }
  deleteColumns(start, n) { this.maxCols -= n; }
  insertColumnsAfter(after, n) { this.maxCols += n; }
  setFrozenRows() {}
  /** Data rows (without header) for assertions. */
  dataRows() {
    return this.cells.slice(1, this.getLastRow()).map((r) => r.slice());
  }
}

class FakeSpreadsheet {
  constructor(name = 'datacenter-panel') {
    this.name = name;
    this.id = 'ss-' + crypto.randomBytes(4).toString('hex');
    this.sheets = [new FakeSheet('Sheet1')];
    this.tz = 'America/Los_Angeles';
  }
  getId() { return this.id; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new FakeSheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets.slice(); }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
  setSpreadsheetTimeZone(tz) { this.tz = tz; }
}

function createFakes() {
  const active = new FakeSpreadsheet();
  const created = new Map();
  const cacheStore = new Map();
  const props = new Map();
  const stats = { propReads: 0, propWrites: 0, lockAvailable: true, triggers: [] };

  const cache = {
    get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
    getAll: (keys) => {
      const o = {};
      keys.forEach((k) => { if (cacheStore.has(k)) o[k] = cacheStore.get(k); });
      return o;
    },
    put: (k, v) => {
      if (k.length > 250) throw new Error('Argument too large: key');
      if (String(v).length > 100 * 1024) throw new Error('Argument too large: value');
      cacheStore.set(k, String(v));
    },
    putAll: (obj) => { Object.keys(obj).forEach((k) => cache.put(k, obj[k])); },
    remove: (k) => { cacheStore.delete(k); },
    removeAll: (keys) => keys.forEach((k) => cacheStore.delete(k)),
  };

  const scriptProps = {
    getProperty: (k) => { stats.propReads++; return props.has(k) ? props.get(k) : null; },
    setProperty: (k, v) => { stats.propWrites++; props.set(k, String(v)); return scriptProps; },
    getProperties: () => { stats.propReads++; return Object.fromEntries(props); },
    setProperties: (obj) => {
      stats.propWrites++;
      Object.keys(obj).forEach((k) => props.set(k, String(obj[k])));
      return scriptProps;
    },
    deleteProperty: (k) => { stats.propWrites++; props.delete(k); return scriptProps; },
  };

  const lock = {
    tryLock: () => stats.lockAvailable,
    waitLock: () => {},
    releaseLock: () => {},
    hasLock: () => true,
  };

  const triggerBuilder = (fn) => {
    const t = { fn, spec: [] };
    const chain = {
      timeBased: () => chain,
      everyMinutes: (m) => { t.spec.push('everyMinutes:' + m); return chain; },
      everyDays: (d) => { t.spec.push('everyDays:' + d); return chain; },
      atHour: (h) => { t.spec.push('atHour:' + h); return chain; },
      create: () => { stats.triggers.push(t); return { getHandlerFunction: () => fn }; },
    };
    return chain;
  };

  const globals = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => active,
      openById: (id) => created.get(id) || (active.id === id ? active : null),
      create: (name) => { const s = new FakeSpreadsheet(name); created.set(s.id, s); return s; },
      flush: () => {},
    },
    CacheService: { getScriptCache: () => cache },
    PropertiesService: { getScriptProperties: () => scriptProps },
    LockService: { getScriptLock: () => lock, getDocumentLock: () => lock },
    ContentService: {
      MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
      createTextOutput: (s) => ({
        content: s,
        mime: null,
        setMimeType(m) { this.mime = m; return this; },
        getContent() { return this.content; },
      }),
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { MD5: 'md5' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) =>
        Array.from(crypto.createHash(alg).update(s, 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
    ScriptApp: {
      getProjectTriggers: () => stats.triggers.map((t) => ({ getHandlerFunction: () => t.fn, _t: t })),
      deleteTrigger: (h) => { stats.triggers = stats.triggers.filter((t) => t !== h._t); },
      newTrigger: triggerBuilder,
    },
  };

  return { globals, active, created, cacheStore, props, stats };
}

module.exports = { createFakes, FakeSheet, FakeSpreadsheet };
