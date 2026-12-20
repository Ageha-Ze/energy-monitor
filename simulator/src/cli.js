#!/usr/bin/env node
// CLI simulator gateway panel datacenter. Contoh: node src/cli.js --scenario demo --broker local
import { parseArgs } from 'node:util';
import { parseWibTimestamp } from 'energy-monitor-contract/core';
import { generateMessages } from './generator.js';
import { SCENARIOS, SCENARIO_NAMES } from './scenarios.js';
import { BROKERS, DEFAULT_SIM_TOPIC, resolveBroker, assertSafeTopic } from './config.js';
import { runStream, mqttSink, postSink } from './runner.js';

const HELP = `Simulator gateway panel datacenter (kontrak v2)

Pemakaian: node src/cli.js [opsi]

  --scenario <nama>     ${SCENARIO_NAMES.join(' | ')} (default normal, env SIM_SCENARIO)
  --broker <url|nama>   ${Object.keys(BROKERS).join(' | ')} | mqtt(s)/ws(s)://host:port (default local, env MQTT_URL)
  --topic <topik>       topik uji (default ${DEFAULT_SIM_TOPIC}, env SIM_TOPIC)
                        Topik asli datacenter/panel/... ditolak di broker non-lokal.
  --no-mqtt             jangan publish MQTT (hanya --post atau --print)
  --post <url>          juga POST tiap payload ke Apps Script/mock (mis. http://127.0.0.1:8787/exec)
  --post-token <token>  ditambahkan sebagai ?token= bila URL belum memuatnya (env POST_TOKEN)
  --post-batch <n>      kirim POST berupa array n payload (default 1, maks 200)
  --seed <n>            seed RNG (default 1)
  --time-factor <n>     percepatan waktu, angka atau max (default 1)
  --start <wib|now>     waktu simulasi awal "YYYY-MM-DD HH:mm:ss" (default now; dengan percepatan: 2 hari lalu)
  --duration <detik>    batas total waktu simulasi
  --loop                ulangi skenario (demo selalu berulang)
  --print               cetak tiap pesan ke layar
  --list                daftar skenario
  --help
`;

const { values: o } = parseArgs({
  options: {
    scenario: { type: 'string' }, broker: { type: 'string' }, topic: { type: 'string' },
    'no-mqtt': { type: 'boolean', default: false }, post: { type: 'string' }, 'post-token': { type: 'string' },
    'post-batch': { type: 'string' }, seed: { type: 'string' }, 'time-factor': { type: 'string' }, start: { type: 'string' },
    duration: { type: 'string' }, loop: { type: 'boolean', default: false }, print: { type: 'boolean', default: false },
    list: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
  },
});

if (o.help) { console.log(HELP); process.exit(0); }
if (o.list) {
  for (const [n, s] of Object.entries(SCENARIOS)) console.log(`${n.padEnd(10)} ${s.description}`);
  console.log(`${'demo'.padEnd(10)} gabungan semua skenario, berulang`);
  process.exit(0);
}

const env = process.env;
const fail = (msg) => { console.error(`[sim] ${msg}`); process.exit(1); };

const scenario = o.scenario ?? env.SIM_SCENARIO ?? 'normal';
const tfRaw = o['time-factor'] ?? env.SIM_TIME_FACTOR ?? '1';
const timeFactor = tfRaw === 'max' ? Infinity : Number(tfRaw);
if (!(timeFactor > 0)) fail(`time-factor tidak valid: ${tfRaw}`);
const seed = Number(o.seed ?? env.SIM_SEED ?? 1);
const batch = Number(o['post-batch'] ?? env.SIM_POST_BATCH ?? 1);
if (!Number.isInteger(batch) || batch < 1 || batch > 200) fail('post-batch harus 1 sampai 200');

let startTs = Math.floor(Date.now() / 1000);
if (o.start && o.start !== 'now') {
  const t = parseWibTimestamp(o.start);
  if (t === null) fail('start harus "YYYY-MM-DD HH:mm:ss" (WIB) atau now');
  startTs = t;
} else if (!(o.start === 'now') && timeFactor > 1) startTs -= 2 * 86400;
const durationS = o.duration ? Number(o.duration) : Infinity;

let brokerUrl = null;
let topic = null;
try {
  if (!o['no-mqtt']) {
    brokerUrl = resolveBroker(o.broker ?? env.MQTT_URL);
    topic = assertSafeTopic(brokerUrl, o.topic ?? env.SIM_TOPIC ?? DEFAULT_SIM_TOPIC);
  }
} catch (e) { fail(e.message); }

let postUrl = o.post ?? env.SIM_POST_URL ?? null;
if (postUrl) {
  const u = new URL(postUrl);
  const token = o['post-token'] ?? env.POST_TOKEN;
  if (token && !u.searchParams.has('token')) u.searchParams.set('token', token);
  postUrl = u.toString();
}

const sinks = [];
let client = null;
if (brokerUrl) {
  const { default: mqtt } = await import('mqtt');
  client = await mqtt.connectAsync(brokerUrl, { clientId: `datacenter-sim-${Math.random().toString(16).slice(2, 10)}` });
  sinks.push(mqttSink(client, topic));
  console.log(`[sim] publish ke ${brokerUrl} topik ${topic}`);
}
if (postUrl) {
  const shown = postUrl.replace(/token=[^&]+/, 'token=***');
  sinks.push(postSink(postUrl, {
    batchSize: batch,
    onResult: (r) => { if (r.error || r.status !== 200 || !r.body?.ok) console.warn(`[sim] POST gagal: ${r.error ?? JSON.stringify(r.body ?? r.status)}`); },
  }));
  console.log(`[sim] POST ke ${shown} (batch ${batch})`);
}
if (!sinks.length && !o.print) fail('Tidak ada tujuan: pakai broker MQTT, --post, atau --print');

const ac = new AbortController();
process.on('SIGINT', () => ac.abort());
process.on('SIGTERM', () => ac.abort());

const messages = generateMessages({ scenario, seed, startTs, durationS, loop: o.loop || scenario === 'demo' });
console.log(`[sim] skenario ${scenario}, seed ${seed}, faktor waktu ${tfRaw}`);
const stats = await runStream(messages, sinks, {
  timeFactor,
  signal: ac.signal,
  onMessage: (m) => {
    if (o.print) console.log(`${m.kind.padEnd(9)} ${m.text}`);
    else if (m.kind !== 'normal') console.log(`[sim] ${m.kind}${m.note ? ` (${m.note})` : ''}`);
  },
});
console.log(`[sim] selesai: ${stats.sent} pesan ${JSON.stringify(stats.byKind)}`);
await client?.endAsync();
