// Exponential backoff with "full jitter": delay = random(0.5..1) * min(max, base * 2^(attempt-1)).
// Half of the delay is kept fixed so retries never become too aggressive.
export function backoffDelay(attempt, { baseMs = 2000, maxMs = 300000, random = Math.random } = {}) {
  const n = Math.max(1, attempt);
  const exp = Math.min(maxMs, baseMs * 2 ** Math.min(n - 1, 30));
  return Math.round(exp * (0.5 + 0.5 * random()));
}
