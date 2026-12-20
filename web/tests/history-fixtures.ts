import type { RouteErrorCode } from 'energy-monitor-contract';

export function RouteErrorFixture(code: RouteErrorCode) {
  return { ok: false, error: { code, message: 'x', retryable: true }, meta: { schema_version: 2, server_ts: 1, cached: false } };
}
