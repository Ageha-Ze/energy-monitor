// Abuse guard for the public broker (QA T-01): device_id allowlist, per-device rate limits
// (token buckets) and a limit on new boot_ids per device per hour. Runs after schema
// validation and before dedup, so dropped messages never poison the dedup cache.

const HOUR_MS = 3600 * 1000;
const MAX_TRACKED_DEVICES = 1000; // bounds memory when no allowlist is set

function createBucket(ratePerMs, burst, nowMs) {
  return { tokens: burst, last: nowMs, ratePerMs, burst };
}

function take(bucket, nowMs) {
  const elapsed = Math.max(0, nowMs - bucket.last);
  bucket.tokens = Math.min(bucket.burst, bucket.tokens + elapsed * bucket.ratePerMs);
  bucket.last = nowMs;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

/**
 * Options (0 disables a limit):
 *   allowedDeviceIds: string[] (empty = accept all)
 *   telemetryPerS, telemetryBurst, eventsPerMin, eventsBurst, newBootsPerHour
 */
export function createGuard({
  allowedDeviceIds = [],
  telemetryPerS = 2,
  telemetryBurst = 120,
  eventsPerMin = 20,
  eventsBurst = 40,
  newBootsPerHour = 10,
  nowMs = Date.now,
} = {}) {
  const allow = new Set(allowedDeviceIds);
  const devices = new Map(); // device_id -> { telemetry, event, boots: Map(boot_id -> firstSeenMs) }
  const dropped = { NOT_ALLOWED: 0, RATE_LIMITED: 0, BOOT_LIMIT: 0 };

  function deviceState(id, now) {
    let d = devices.get(id);
    if (d) {
      // Refresh recency (Map keeps insertion order, oldest first).
      devices.delete(id);
    } else {
      d = {
        telemetry: telemetryPerS > 0 ? createBucket(telemetryPerS / 1000, Math.max(1, telemetryBurst), now) : null,
        event: eventsPerMin > 0 ? createBucket(eventsPerMin / 60000, Math.max(1, eventsBurst), now) : null,
        boots: new Map(),
      };
      while (devices.size >= MAX_TRACKED_DEVICES) devices.delete(devices.keys().next().value);
    }
    devices.set(id, d);
    return d;
  }

  function drop(reason) {
    dropped[reason] += 1;
    return { ok: false, reason };
  }

  return {
    /** kind: 'telemetry' | 'event' | 'status'. Returns { ok: true } or { ok: false, reason }. */
    check(kind, msg) {
      if (allow.size > 0 && !allow.has(msg.device_id)) return drop('NOT_ALLOWED');
      if (kind === 'status') return { ok: true };
      const now = nowMs();
      const d = deviceState(msg.device_id, now);

      if (newBootsPerHour > 0 && !d.boots.has(msg.boot_id)) {
        let recent = 0;
        for (const [boot, first] of d.boots) {
          if (now - first >= HOUR_MS) d.boots.delete(boot);
          else recent += 1;
        }
        if (recent >= newBootsPerHour) return drop('BOOT_LIMIT');
        d.boots.set(msg.boot_id, now);
      }

      const bucket = kind === 'telemetry' ? d.telemetry : d.event;
      if (bucket && !take(bucket, now)) return drop('RATE_LIMITED');
      return { ok: true };
    },
    get dropped() {
      return dropped;
    },
    get allowlistEnabled() {
      return allow.size > 0;
    },
  };
}

/** Logs at most one line per key per intervalMs, reporting how many were suppressed. */
export function createLogThrottle({ intervalMs = 60000, nowMs = Date.now, maxKeys = 1000 } = {}) {
  const seen = new Map(); // key -> { at, suppressed }
  return {
    /** Returns null to stay quiet, or { suppressed } when a line should be logged now. */
    hit(key) {
      const now = nowMs();
      const s = seen.get(key);
      if (s && now - s.at < intervalMs) {
        s.suppressed += 1;
        return null;
      }
      if (!s && seen.size >= maxKeys) seen.clear();
      const suppressed = s ? s.suppressed : 0;
      seen.set(key, { at: now, suppressed: 0 });
      return { suppressed };
    },
  };
}
