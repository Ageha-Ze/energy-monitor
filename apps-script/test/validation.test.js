'use strict';
// Item validation in Lib.gs against the shared fixtures and, when schema/node_modules is installed,
// against the reference ajv validator in schema/index.js (differential test).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { loadLib, fixture, manifest, ROOT } = require('./helpers/load');

const G = loadLib();
const M = manifest();
const NOW = M.reference_now;

// Apps Script applies no "too old" limit (docs/data-contract.md, Aturan waktu).
function expectedForAppsScript(expect) {
  if (expect === 'valid' || expect === 'TS_TOO_OLD') return 'valid';
  return expect;
}

test('fixture telemetry dan event: hasil sesuai manifest (aturan Apps Script)', () => {
  const cases = M.cases.filter((c) => (c.kind === 'telemetry' || c.kind === 'event') && c.file.endsWith('.json'));
  assert.ok(cases.length >= 30);
  for (const c of cases) {
    const res = G.validateItem(c.kind, fixture(c.file), NOW);
    const got = res.ok ? 'valid' : res.code;
    assert.equal(got, expectedForAppsScript(c.expect), `${c.file}: ${res.message || ''}`);
  }
});

test('pesan error meniru ajv', () => {
  const t = fixture('invalid/telemetry.out-of-range-soc.json');
  assert.equal(G.validateItem('telemetry', t, NOW).message, '/soc_pct must be <= 100');
  const m = fixture('invalid/telemetry.missing-field.json');
  assert.match(G.validateItem('telemetry', m, NOW).message, /must have required property 'battery'/);
});

test('TS_IN_FUTURE: batas tepat 60 detik', () => {
  const t = fixture('valid/telemetry.utility-normal.json');
  assert.equal(G.validateItem('telemetry', { ...t, ts: NOW + 60 }, NOW).ok, true);
  assert.equal(G.validateItem('telemetry', { ...t, ts: NOW + 61 }, NOW).code, 'TS_IN_FUTURE');
  // Hours old data from the bridge retry queue is accepted.
  assert.equal(G.validateItem('telemetry', { ...t, ts: NOW - 86400 }, NOW).ok, true);
});

test('detail: panjang dihitung per code point, karakter kontrol ditolak', () => {
  const e = fixture('valid/event.boot.json');
  assert.equal(G.validateItem('event', { ...e, detail: '\u{1F50B}'.repeat(120) }, NOW).ok, true);
  assert.equal(G.validateItem('event', { ...e, detail: 'a'.repeat(121) }, NOW).code, 'SCHEMA_INVALID');
  assert.equal(G.validateItem('event', { ...e, detail: 'a\u007f' }, NOW).code, 'SCHEMA_INVALID');
  assert.equal(G.validateItem('event', { ...e, detail: '' }, NOW).ok, true);
});

// ---------------------------------------------------------------------------
// Differential test against ajv (schema/index.js)
// ---------------------------------------------------------------------------

const schemaIndex = path.join(ROOT, '..', 'schema', 'index.js');
const ajvInstalled = fs.existsSync(path.join(ROOT, '..', 'schema', 'node_modules', 'ajv'));

function leafPaths(obj, prefix = []) {
  const out = [];
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push([...prefix, k], ...leafPaths(v, [...prefix, k]));
    else out.push([...prefix, k]);
  }
  return out;
}

function withValue(obj, p, value, del = false) {
  const copy = structuredClone(obj);
  let cur = copy;
  for (let i = 0; i < p.length - 1; i++) cur = cur[p[i]];
  if (del) delete cur[p[p.length - 1]];
  else cur[p[p.length - 1]] = value;
  return copy;
}

const MUTATIONS = [
  null, true, 'x', '', '=1+1', 0, -1, 1, 2, 1.5, -0.1, -0.11, 3.2, 3.21, -3.21, 26, 26.01, 85, 85.01, -5.01,
  100, 100.1, 10080, 10081, -127, -128, 1700000000, 1699999999, 4102444800, 4102444801, 4294967295,
  4294967296, 1794707996000, [], {}, 'utility', 'battery', 'boot', 'em-proto-01', 'EM', '3fa92c10', '3FA92C10',
];

test('diferensial: validateSchema setara dengan ajv untuk mutasi fixture', { skip: !ajvInstalled && 'schema/node_modules belum dipasang' }, async () => {
  const { createValidator } = await import(pathToFileURL(schemaIndex).href);
  const { validate } = createValidator();
  const bases = [
    ['telemetry', fixture('valid/telemetry.utility-normal.json')],
    ['telemetry', fixture('valid/telemetry.runtime-null.json')],
    ['event', fixture('valid/event.ats-transfer.json')],
  ];
  let checked = 0;
  for (const [kind, base] of bases) {
    const variants = [base, { ...base, extra: 1 }, [], null, 'str'];
    for (const p of leafPaths(base)) {
      variants.push(withValue(base, p, undefined, true));
      for (const v of MUTATIONS) variants.push(withValue(base, p, v));
      if (p.length === 1 && base[p[0]] && typeof base[p[0]] === 'object') variants.push(withValue(base, [...p, 'extra'], 1));
    }
    for (const msg of variants) {
      const ref = validate(kind, msg, { checkTs: false });
      const mine = G.validateSchema(kind, msg);
      const refCode = ref.ok ? 'valid' : ref.code;
      const myCode = mine.ok ? 'valid' : mine.code;
      assert.equal(myCode, refCode, `${kind} ${JSON.stringify(msg).slice(0, 200)}`);
      checked++;
    }
  }
  assert.ok(checked > 1000, `checked ${checked}`);
});

test('alignRange dan unsanitizeCell sama dengan schema/index.js', { skip: !ajvInstalled && 'schema/node_modules belum dipasang' }, async () => {
  const ref = await import(pathToFileURL(schemaIndex).href);
  for (const [f, t] of [[0, 1], [59, 61], [1794700830, 1794708031], [1794700800, 1794704400], [-61, 5]]) {
    for (const b of [0, 60, 300, 900, 3600]) {
      assert.deepEqual({ ...G.alignRange(f, t, b) }, ref.alignRange(f, t, b), `${f} ${t} ${b}`);
    }
  }
  for (const v of ["'=x", "'+1", "'-", "'@a", "'\tx", "'\rx", "'abc", "''=x", '=x', '', 5, null, true]) {
    assert.equal(G.unsanitizeCell(v), ref.unsanitizeCell(v), String(v));
    assert.equal(G.sanitizeCell(v), ref.sanitizeCell(v), String(v));
  }
  for (const code of Object.keys(ref.API_ERROR_RETRYABLE)) {
    assert.equal(G.ERROR_RETRYABLE[code], ref.API_ERROR_RETRYABLE[code], code);
  }
  assert.deepEqual(Object.keys(G.ERROR_RETRYABLE).sort(), Object.keys(ref.API_ERROR_RETRYABLE).sort());
});
