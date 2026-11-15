#!/usr/bin/env node
// Builds and runs the pure-logic unit tests, then validates every payload the
// serializer dumped against schema/ (contract v1).
//
// Compiler selection:
//   CXX=g++ (or clang++)          -> native host executable
//   otherwise WASM_CLANG or an Android NDK clang (auto-detected) -> wasm32, run in Node
//
// Usage: node firmware/test/run-tests.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const srcDir = join(repo, 'firmware', 'energy_monitor', 'src');
const coreDir = join(srcDir, 'core');
const outDir = join(here, 'build');
const dumpDir = join(outDir, 'dumps');
mkdirSync(dumpDir, { recursive: true });

const sources = [
  join(here, 'test_main.cpp'),
  join(here, 'wasm_shim.cpp'),
  ...readdirSync(coreDir).filter((f) => f.endsWith('.cpp')).map((f) => join(coreDir, f)),
];
const common = ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Wshadow', '-Wconversion',
  '-Wno-sign-conversion', '-Werror', `-I${srcDir}`];

function findWasmClang() {
  if (process.env.WASM_CLANG) return process.env.WASM_CLANG;
  const exe = process.platform === 'win32' ? 'clang++.exe' : 'clang++';
  const roots = [];
  if (process.env.ANDROID_NDK_HOME) roots.push(process.env.ANDROID_NDK_HOME);
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
    (process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'));
  if (sdk && existsSync(join(sdk, 'ndk'))) {
    for (const v of readdirSync(join(sdk, 'ndk')).sort().reverse()) roots.push(join(sdk, 'ndk', v));
  }
  for (const r of roots) {
    const pre = join(r, 'toolchains', 'llvm', 'prebuilt');
    if (!existsSync(pre)) continue;
    for (const host of readdirSync(pre)) {
      const p = join(pre, host, 'bin', exe);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

let output;
if (process.env.CXX) {
  const exe = join(outDir, process.platform === 'win32' ? 'tests.exe' : 'tests');
  console.log(`compiler (native): ${process.env.CXX}`);
  execFileSync(process.env.CXX, [...common, '-o', exe, ...sources], { stdio: 'inherit' });
  const r = spawnSync(exe, { encoding: 'utf8' });
  output = { text: r.stdout + r.stderr, failures: r.status };
} else {
  const clang = findWasmClang();
  if (!clang) {
    console.error('No compiler found. Set CXX=g++ or WASM_CLANG=/path/to/clang++ (wasm32 target).');
    process.exit(2);
  }
  const wasm = join(outDir, 'tests.wasm');
  console.log(`compiler (wasm32, run in Node ${process.version}): ${clang}`);
  execFileSync(clang, [
    '--target=wasm32', '-nostdlib', '-ffreestanding', '-fno-exceptions', '-fno-rtti',
    '-fno-threadsafe-statics', '-mbulk-memory', ...common,
    '-Wl,--no-entry', '-Wl,--export=run_tests', '-Wl,--export=__wasm_call_ctors',
    '-Wl,-z,stack-size=1048576', '-o', wasm, ...sources,
  ], { stdio: 'inherit' });
  const { readFileSync } = await import('node:fs');
  let text = '';
  let memory;
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: {
      write: (ptr, len) => {
        text += Buffer.from(new Uint8Array(memory.buffer, ptr, len)).toString('latin1');
      },
    },
  });
  memory = instance.exports.memory;
  instance.exports.__wasm_call_ctors();
  const failures = instance.exports.run_tests();
  output = { text, failures };
}

// Split dumps from log lines.
const dumps = [];
for (const line of output.text.split('\n')) {
  if (line.startsWith('@@DUMP ')) {
    const [, kind, name, ...rest] = line.split(' ');
    dumps.push({ kind, name, json: rest.join(' ') });
  } else if (line.trim()) {
    console.log(line);
  }
}

const { createValidator } = await import(pathToFileURL(join(repo, 'schema', 'index.js')).href);
const { validateRaw } = createValidator();
let schemaFailures = 0;
dumps.forEach((d, idx) => {
  writeFileSync(join(dumpDir, `${String(idx).padStart(2, '0')}-${d.kind}-${d.name}.json`), d.json);
  let nowS;
  try { nowS = JSON.parse(d.json).ts; } catch { /* reported below */ }
  const res = validateRaw(d.kind, d.json, { nowS });
  if (!res.ok) {
    schemaFailures++;
    console.log(`SCHEMA FAIL ${d.kind}/${d.name}: ${res.code} ${res.message}\n    ${d.json}`);
  }
});
console.log(`schema: ${dumps.length} payloads validated, ${schemaFailures} failed (dumps in ${dumpDir})`);

// Negative control: a corrupted dump must be rejected, proving the validator is live.
const firstTel = dumps.find((d) => d.kind === 'telemetry');
if (firstTel) {
  const bad = JSON.parse(firstTel.json);
  bad.extra = 1;
  const res = validateRaw('telemetry', JSON.stringify(bad), { nowS: bad.ts });
  if (res.ok) {
    schemaFailures++;
    console.log('SCHEMA FAIL negative control: corrupted telemetry was accepted');
  }
}

const ok = output.failures === 0 && schemaFailures === 0 && dumps.length > 0;
console.log(ok ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(ok ? 0 : 1);
