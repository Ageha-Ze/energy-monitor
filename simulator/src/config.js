// Target broker dan penjaga topik. Simulator tidak boleh menimpa data panel nyata milik tim Mas Danu.
import { DEFAULT_TOPIC } from 'energy-monitor-contract/core';

export const REAL_TOPIC = DEFAULT_TOPIC; // datacenter/panel/smart_edge_module/telemetry
export const DEFAULT_SIM_TOPIC = 'datacenter-sim/panel/smart_edge_module/telemetry';

export const BROKERS = {
  local: 'mqtt://localhost:1883',
  emqx: 'mqtt://broker.emqx.io:1883',
};

export function resolveBroker(arg) {
  const v = (arg ?? 'local').trim();
  const url = BROKERS[v] ?? v;
  if (!/^(mqtt|mqtts|ws|wss):\/\//.test(url)) throw new Error(`URL broker tidak valid: ${v}. Pakai local, emqx, atau mqtt(s)/ws(s)://host:port`);
  return url;
}

const normalizeTopic = (t) => t.trim().replace(/^\/+|\/+$/g, '').toLowerCase();

export function isLoopbackBroker(url) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * Tolak topik asli di broker mana pun selain loopback (broker lokal untuk uji dashboard lokal tidak berbahaya),
 * dan tolak karakter wildcard. Mengembalikan topik yang sudah dibersihkan.
 */
export function assertSafeTopic(brokerUrl, topic) {
  if (typeof topic !== 'string' || !topic.trim()) throw new Error('Topik kosong');
  if (/[+#]/.test(topic)) throw new Error('Topik publish tidak boleh memuat wildcard + atau #');
  if (normalizeTopic(topic) === normalizeTopic(REAL_TOPIC) && !isLoopbackBroker(brokerUrl)) {
    throw new Error(
      `DITOLAK: topik ${REAL_TOPIC} adalah data panel nyata milik tim Mas Danu. ` +
        `Pakai topik uji, mis. ${DEFAULT_SIM_TOPIC}.`,
    );
  }
  return topic.trim();
}
