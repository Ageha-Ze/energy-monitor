// Loads the .gs files into this Node realm the same way Apps Script does: one shared global scope.
// Lib.gs and Code.gs only use `var` and function declarations at top level, so they become globals.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURES = path.join(ROOT, '..', 'schema', 'fixtures');

function runGs(file) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file });
}

function loadLib() {
  runGs('Lib.gs');
  return globalThis;
}

/** Installs fake Apps Script services as globals, then loads Lib.gs and Code.gs. */
function loadAll(fakes) {
  Object.assign(globalThis, fakes);
  runGs('Lib.gs');
  runGs('Code.gs');
  return globalThis;
}

function fixture(rel) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, rel), 'utf8'));
}

function fixtureText(rel) {
  return fs.readFileSync(path.join(FIXTURES, rel), 'utf8');
}

function manifest() {
  return fixture('manifest.json');
}

/** Plain JSON copy, handy for deepStrictEqual on values built by the .gs code. */
function plain(v) {
  return JSON.parse(JSON.stringify(v));
}

module.exports = { loadLib, loadAll, fixture, fixtureText, manifest, plain, ROOT, FIXTURES };
