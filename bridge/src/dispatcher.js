// Sends queued jobs one at a time. A failure pauses all sending (global backoff),
// because failures are almost always shared (network down, Apps Script busy, bad token).
import { backoffDelay } from './backoff.js';
import { buildBody, bodyTooLarge } from './sender.js';

export function createDispatcher({
  queue,
  post,
  token,
  log,
  retryBaseMs = 2000,
  retryMaxMs = 300000,
  retryUnauthorizedMs = 600000,
  random = Math.random,
  onResult = () => {},
}) {
  let running = false;
  let stopped = false;
  let timer = null;
  let failures = 0;
  let current = null; // promise of the running loop

  function scheduleRetry(delay) {
    timer = setTimeout(() => {
      timer = null;
      kick();
    }, delay);
  }

  async function loop() {
    while (!stopped) {
      const job = queue.next();
      if (!job) return;
      const body = buildBody(token, job);
      if (bodyTooLarge(body)) {
        if (!queue.split(job.id)) {
          log.error('single item exceeds body limit, dropped', { job: job.id });
          queue.remove(job.id);
        }
        continue;
      }
      const res = await post(job, body);
      onResult(res, job);
      const counts = { readings: job.readings.length, events: job.events.length };
      switch (res.outcome) {
        case 'ok': {
          failures = 0;
          queue.remove(job.id);
          const d = res.data ?? {};
          const rejected = (d.readings?.rejected ?? 0) + (d.events?.rejected ?? 0);
          const fields = {
            ...counts,
            accepted: (d.readings?.accepted ?? 0) + (d.events?.accepted ?? 0),
            duplicate: (d.readings?.duplicate ?? 0) + (d.events?.duplicate ?? 0),
            rejected,
            queue: queue.length,
          };
          if (rejected > 0) log.warn('sent, some items rejected by Apps Script', { ...fields, rejected_items: (d.rejected_items ?? []).slice(0, 5) });
          else log.info('sent', fields);
          break;
        }
        case 'split':
          log.warn('Apps Script PAYLOAD_TOO_LARGE, splitting batch', counts);
          if (!queue.split(job.id)) {
            log.error('single item rejected as too large, dropped', counts);
            queue.remove(job.id);
          }
          break;
        case 'drop':
          log.error('batch dropped (non-retryable)', { ...counts, code: res.code, message: res.message });
          queue.remove(job.id);
          break;
        case 'unauthorized': {
          failures += 1;
          queue.markAttempt(job.id, res.code);
          const delay = retryUnauthorizedMs;
          log.error('UNAUTHORIZED from Apps Script: check APPS_SCRIPT_TOKEN and API_TOKENS. Data is kept in queue', {
            retry_in_ms: delay,
            queue: queue.length,
          });
          if (!stopped) scheduleRetry(delay);
          return;
        }
        default: {
          failures += 1;
          queue.markAttempt(job.id, res.reason ?? res.code);
          const delay = backoffDelay(failures, { baseMs: retryBaseMs, maxMs: retryMaxMs, random });
          log.warn('send failed, will retry', { reason: res.reason ?? res.code, attempt: failures, retry_in_ms: delay, queue: queue.length });
          if (!stopped) scheduleRetry(delay);
          return;
        }
      }
    }
  }

  function kick() {
    if (running || timer || stopped) return;
    running = true;
    current = loop()
      .catch((e) => log.error('dispatcher crashed', { error: e.stack ?? e.message }))
      .finally(() => {
        running = false;
        current = null;
      });
  }

  return {
    kick,
    /** Stops sending; waits for the in-flight request (if any). */
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      if (current) await current;
    },
    get failures() {
      return failures;
    },
    get waiting() {
      return timer !== null;
    },
    get busy() {
      return running;
    },
  };
}
