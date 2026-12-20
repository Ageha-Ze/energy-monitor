// Menjalankan aliran pesan ke sink (MQTT, HTTP POST) dengan pacing waktu nyata dan faktor percepatan.
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * sinks: [{ send(msg), flush?() }]. timeFactor Infinity = tanpa jeda.
 * Mengembalikan statistik { sent, byKind }.
 */
export async function runStream(messages, sinks, { timeFactor = 1, signal, onMessage } = {}) {
  const stats = { sent: 0, byKind: {} };
  for (const msg of messages) {
    if (signal?.aborted) break;
    const waitMs = Number.isFinite(timeFactor) ? (msg.delayS * 1000) / timeFactor : 0;
    if (waitMs > 0) {
      try {
        await sleep(waitMs, undefined, { signal });
      } catch {
        break;
      }
    }
    await Promise.all(sinks.map((s) => s.send(msg)));
    stats.sent += 1;
    stats.byKind[msg.kind] = (stats.byKind[msg.kind] ?? 0) + 1;
    onMessage?.(msg);
  }
  await Promise.all(sinks.map((s) => s.flush?.()));
  return stats;
}

/** Sink MQTT: client.publishAsync(topic, text). */
export function mqttSink(client, topic, { qos = 0 } = {}) {
  return { send: (msg) => client.publishAsync(topic, msg.text, { qos }) };
}

/**
 * Sink HTTP POST ke Apps Script (meniru node HTTP request Node-RED). batchSize 1 = satu POST per pesan.
 * Batch: array payload valid; pesan yang bukan JSON dikirim sendiri apa adanya.
 * onResult(info) dipanggil per POST dengan { status, body, count, error }.
 */
export function postSink(url, { batchSize = 1, maxWaitMs = 15000, onResult, fetchImpl = fetch } = {}) {
  let buffer = [];
  let timer = null;
  const results = [];

  async function post(bodyText, count) {
    let info;
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: bodyText });
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch { /* bukan JSON */ }
      info = { status: res.status, body, count };
    } catch (err) {
      info = { status: 0, body: null, count, error: String(err.message ?? err) };
    }
    results.push(info);
    onResult?.(info);
  }

  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (!buffer.length) return;
    const items = buffer;
    buffer = [];
    await post(items.length === 1 && batchSize === 1 ? JSON.stringify(items[0]) : JSON.stringify(items), items.length);
  }

  return {
    results,
    async send(msg) {
      let obj = null;
      try { obj = JSON.parse(msg.text); } catch { /* rusak */ }
      if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
        await post(msg.text, 1);
        return;
      }
      buffer.push(obj);
      if (buffer.length >= batchSize) await flush();
      else if (!timer) {
        timer = setTimeout(() => { flush().catch(() => {}); }, maxWaitMs);
        timer.unref?.();
      }
    },
    flush,
  };
}
