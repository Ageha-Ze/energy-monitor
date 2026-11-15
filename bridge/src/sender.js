// HTTP client for Apps Script doPost and response classification per contract.
import { MAX_POST_BODY_BYTES } from 'energy-monitor-contract';

/**
 * Maps an HTTP response to an outcome:
 *  ok            -> remove job
 *  retry         -> network, non-200, non-JSON, LOCK_TIMEOUT, INTERNAL, unknown retryable
 *  unauthorized  -> keep job, long backoff, loud log
 *  split         -> PAYLOAD_TOO_LARGE
 *  drop          -> BAD_REQUEST and other non-retryable errors
 */
export function classifyResponse(status, bodyText) {
  if (status !== 200) return { outcome: 'retry', reason: `HTTP ${status}` };
  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return { outcome: 'retry', reason: 'response is not JSON' };
  }
  if (!body || typeof body !== 'object' || typeof body.ok !== 'boolean') {
    return { outcome: 'retry', reason: 'response has no ok field' };
  }
  if (body.ok) return { outcome: 'ok', data: body.data };
  const code = body.error?.code ?? 'UNKNOWN';
  const message = String(body.error?.message ?? '');
  switch (code) {
    case 'UNAUTHORIZED':
      return { outcome: 'unauthorized', code, message };
    case 'PAYLOAD_TOO_LARGE':
      return { outcome: 'split', code, message };
    case 'LOCK_TIMEOUT':
    case 'INTERNAL':
      return { outcome: 'retry', code, reason: code, message };
    case 'BAD_REQUEST':
      return { outcome: 'drop', code, message };
    default:
      return body.error?.retryable === true
        ? { outcome: 'retry', code, reason: code, message }
        : { outcome: 'drop', code, message };
  }
}

export function buildBody(token, job) {
  return JSON.stringify({ token, readings: job.readings, events: job.events });
}

export function bodyTooLarge(body) {
  return Buffer.byteLength(body, 'utf8') > MAX_POST_BODY_BYTES;
}

export function createSender({ url, token, timeoutMs = 30000, fetchFn = globalThis.fetch }) {
  return async function post(job, body = buildBody(token, job)) {
    let res;
    try {
      // fetch follows the Apps Script 302 redirect to script.googleusercontent.com by default.
      res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      return { outcome: 'retry', reason: `network: ${e.cause?.code ?? e.name ?? 'error'} ${e.message}`.trim() };
    }
    let text = '';
    try {
      text = await res.text();
    } catch (e) {
      return { outcome: 'retry', reason: `read body failed: ${e.message}` };
    }
    return classifyResponse(res.status, text);
  };
}
