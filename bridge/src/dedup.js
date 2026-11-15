// LRU set with TTL. Keys are kept in insertion order (= first-seen time order),
// so expired keys are always at the front of the Map.
export function createDedup({ ttlMs = 30 * 60 * 1000, maxKeys = 20000, now = Date.now } = {}) {
  const seen = new Map(); // key -> firstSeenMs

  function prune(t) {
    for (const [key, at] of seen) {
      if (t - at < ttlMs && seen.size <= maxKeys) break;
      seen.delete(key);
    }
  }

  return {
    /** Returns true if key was already seen (duplicate); otherwise records it and returns false. */
    check(key) {
      const t = now();
      prune(t);
      const at = seen.get(key);
      if (at !== undefined && t - at < ttlMs) return true;
      seen.set(key, t);
      prune(t);
      return false;
    },
    get size() {
      return seen.size;
    },
  };
}
