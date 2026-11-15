// Validation pipeline for incoming MQTT messages (contract: size, JSON, version, schema, ts window, dedup).
// An optional guard (allowlist, rate limits) runs between validation and dedup.
import { createValidator, dedupKey, kindFromTopic } from 'energy-monitor-contract';

export function createPipeline({ topicPrefix, validator = createValidator(), dedup, guard = null, nowMs = Date.now }) {
  return {
    /**
     * Returns { kind, result, value?, code?, message? } with result:
     * 'accepted' | 'rejected' | 'limited' | 'duplicate' | 'status' | 'ignored'.
     * 'limited' carries code NOT_ALLOWED | RATE_LIMITED | BOOT_LIMIT (bridge-local, not a contract code).
     */
    handle(topic, payload) {
      const kind = kindFromTopic(topicPrefix, topic);
      if (!kind) return { kind: null, result: 'ignored' };
      const nowS = Math.floor(nowMs() / 1000);
      const res = validator.validateRaw(kind, payload, { nowS, checkTs: kind !== 'status' });
      if (!res.ok) return { kind, result: 'rejected', code: res.code, message: res.message };
      if (guard) {
        const g = guard.check(kind, res.value);
        if (!g.ok) return { kind, result: 'limited', code: g.reason, value: res.value };
      }
      if (kind === 'status') return { kind, result: 'status', value: res.value };
      if (dedup.check(dedupKey(kind, res.value))) return { kind, result: 'duplicate', value: res.value };
      return { kind, result: 'accepted', value: res.value };
    },
  };
}
