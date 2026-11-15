// Validation pipeline for incoming MQTT messages (contract: size, JSON, version, schema, ts window, dedup).
import { createValidator, dedupKey, kindFromTopic } from 'energy-monitor-contract';

export function createPipeline({ topicPrefix, validator = createValidator(), dedup, nowMs = Date.now }) {
  return {
    /**
     * Returns { kind, result, value?, code?, message? } with result:
     * 'accepted' | 'rejected' | 'duplicate' | 'status' | 'ignored'.
     */
    handle(topic, payload) {
      const kind = kindFromTopic(topicPrefix, topic);
      if (!kind) return { kind: null, result: 'ignored' };
      const nowS = Math.floor(nowMs() / 1000);
      const res = validator.validateRaw(kind, payload, { nowS, checkTs: kind !== 'status' });
      if (!res.ok) return { kind, result: 'rejected', code: res.code, message: res.message };
      if (kind === 'status') return { kind, result: 'status', value: res.value };
      if (dedup.check(dedupKey(kind, res.value))) return { kind, result: 'duplicate', value: res.value };
      return { kind, result: 'accepted', value: res.value };
    },
  };
}
