// CLI configuration helpers (pure, unit tested).
import { isValidTopicPrefix } from 'energy-monitor-contract';

export const BROKERS = {
  local: 'mqtt://localhost:1883', // aedes from bridge (npm run broker), no TLS
  hivemq: 'mqtts://broker.hivemq.com:8883', // public HiveMQ over TLS
  'hivemq-tcp': 'mqtt://broker.hivemq.com:1883', // public HiveMQ without TLS
};

// Old placeholder prefixes that pass the pattern (QA S-09).
export const EXAMPLE_PREFIXES = ['emon/ganti0dengan0hex0acak0minimal024'];

/** Broker name from BROKERS or a URL. Throws on unsupported schemes. */
export function resolveBroker(arg) {
  const url = BROKERS[arg] ?? arg;
  let protocol;
  try {
    protocol = new URL(url).protocol;
  } catch {
    protocol = null;
  }
  if (!['mqtt:', 'mqtts:', 'ws:', 'wss:'].includes(protocol)) {
    throw new Error(`Broker "${arg}" tidak dikenal. Pakai ${Object.keys(BROKERS).join(' | ')} atau URL mqtt://, mqtts://, ws://, wss://`);
  }
  return url;
}

/** Returns an error message, or null when the prefix is usable. */
export function checkTopicPrefix(prefix) {
  const howTo = 'Buat segmen acak: node -e "console.log(require(\'crypto\').randomBytes(16).toString(\'hex\'))"';
  if (EXAMPLE_PREFIXES.includes(prefix)) {
    return `TOPIC_PREFIX masih nilai contoh dari .env.example. Ganti dengan prefix sendiri (sama dengan bridge dan web). ${howTo}`;
  }
  if (!isValidTopicPrefix(prefix)) return `TOPIC_PREFIX tidak ada atau tidak valid. Contoh bentuk: emon/<32 hex>. ${howTo}`;
  return null;
}
