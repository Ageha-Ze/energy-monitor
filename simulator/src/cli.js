#!/usr/bin/env node
// CLI: node src/cli.js --scenario outage --broker local
import { parseArgs } from 'node:util';
import mqtt from 'mqtt';
import { isValidTopicPrefix } from 'energy-monitor-contract';
import { createSimulator } from './runner.js';
import { SCENARIOS, getScenario } from './scenarios.js';

const BROKERS = {
  local: 'mqtt://localhost:1883',
  hivemq: 'mqtt://broker.hivemq.com:1883',
};

const HELP = `Simulator energy monitor

Pemakaian: node src/cli.js [opsi]

  --scenario <nama>     ${[...Object.keys(SCENARIOS), 'demo'].join(' | ')} (default normal, env SIM_SCENARIO)
  --broker <url|nama>   local | hivemq | mqtt://host:port (default env MQTT_URL atau local)
  --prefix <prefix>     TOPIC_PREFIX (default env TOPIC_PREFIX, wajib)
  --device <id>         device_id (default env DEVICE_ID atau em-sim-01)
  --interval <ms>       interval telemetry (default 2000, env SIM_INTERVAL_MS)
  --time-factor <n>     percepat waktu fisika (default dari skenario, env SIM_TIME_FACTOR)
  --soc <persen>        SOC awal (default 95)
  --loop                ulangi skenario terus (demo selalu berulang)
  --seed <n>            seed acak (reproducible)
  --list                tampilkan daftar skenario
  --help
`;

const { values: opt } = parseArgs({
  options: {
    scenario: { type: 'string' },
    broker: { type: 'string' },
    prefix: { type: 'string' },
    device: { type: 'string' },
    interval: { type: 'string' },
    'time-factor': { type: 'string' },
    soc: { type: 'string' },
    loop: { type: 'boolean', default: false },
    seed: { type: 'string' },
    list: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (opt.help) {
  console.log(HELP);
  process.exit(0);
}
if (opt.list) {
  for (const [name, def] of Object.entries(SCENARIOS)) console.log(`${name.padEnd(8)} ${def.description} (faktor waktu ${def.timeFactor})`);
  console.log(`${'demo'.padEnd(8)} semua skenario berurutan, berulang`);
  process.exit(0);
}

const env = process.env;
const scenarioName = opt.scenario ?? env.SIM_SCENARIO ?? 'normal';
const brokerArg = opt.broker ?? env.MQTT_URL ?? 'local';
const url = BROKERS[brokerArg] ?? brokerArg;
const topicPrefix = opt.prefix ?? env.TOPIC_PREFIX;
const deviceId = opt.device ?? env.DEVICE_ID ?? 'em-sim-01';
const intervalMs = Number(opt.interval ?? env.SIM_INTERVAL_MS ?? 2000);
const tf = opt['time-factor'] ?? env.SIM_TIME_FACTOR;
const timeFactor = tf === undefined || tf === '' ? null : Number(tf);

function fail(msg) {
  console.error(msg);
  process.exit(2);
}
if (!isValidTopicPrefix(topicPrefix)) {
  fail('TOPIC_PREFIX tidak ada atau tidak valid. Contoh: emon/<32 hex>. Buat: node -e "console.log(require(\'crypto\').randomBytes(16).toString(\'hex\'))"');
}
if (!/^[a-z][a-z0-9-]{2,31}$/.test(deviceId)) fail('device_id tidak valid (pola ^[a-z][a-z0-9-]{2,31}$)');
if (!Number.isFinite(intervalMs) || intervalMs < 50) fail('--interval minimal 50 ms');
if (timeFactor !== null && !(timeFactor > 0)) fail('--time-factor harus > 0');

let scenario;
try {
  scenario = getScenario(scenarioName);
} catch (e) {
  fail(e.message);
}

const log = (level, msg) => {
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [sim] ${msg}`;
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
};

const sim = createSimulator({
  connect: mqtt.connect,
  url,
  mqttOptions: { username: env.MQTT_USERNAME || undefined, password: env.MQTT_PASSWORD || undefined },
  topicPrefix,
  deviceId,
  intervalMs,
  timeFactor,
  scenario,
  loop: opt.loop || scenarioName === 'demo',
  initialSoc: Number(opt.soc ?? 95),
  seed: opt.seed !== undefined ? Number(opt.seed) : undefined,
  log,
});

let safeUrl = url;
try {
  const u = new URL(url);
  safeUrl = `${u.protocol}//${u.host}`;
} catch {}
log('info', `scenario ${scenarioName}: ${scenario.description}`);
log('info', `broker ${safeUrl}, device ${deviceId}, interval ${intervalMs} ms, boot_id ${sim.bootId}`);
sim.start();

const stop = async () => {
  await sim.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
await sim.done;
process.exit(0);
