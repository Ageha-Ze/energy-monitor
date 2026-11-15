// Response envelope helpers shared by route handlers and the browser client.
import { API_ERROR_RETRYABLE, ROUTE_ERROR_HTTP_STATUS } from 'energy-monitor-contract';
import { SCHEMA_VERSION, type ApiErrorCode, type ApiSuccess, type RouteError, type RouteErrorCode } from './contract';

/** Where the route handler got its data. Web-internal, not part of the contract. */
export type DataSource = 'apps-script' | 'demo';

/** Envelope returned by our route handlers (contract RouteError for failures). */
export type RouteEnvelope<T> = ApiSuccess<T> | RouteError;
export type RouteResponse<T> = RouteEnvelope<T> & { source: DataSource };

export function errorEnvelope(code: RouteErrorCode, message: string, retryable: boolean, nowS: number): RouteError {
  return {
    ok: false,
    error: { code, message, retryable },
    meta: { schema_version: SCHEMA_VERSION, server_ts: nowS, cached: false },
  };
}

function isEnvelopeWith(x: unknown, codes: Readonly<Record<string, unknown>>): boolean {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  if (typeof o.meta !== 'object' || o.meta === null) return false;
  if (o.ok === true) return 'data' in o;
  if (o.ok === false) {
    const e = o.error as Record<string, unknown> | null | undefined;
    return (
      typeof e === 'object' &&
      e !== null &&
      typeof e.code === 'string' &&
      Object.hasOwn(codes, e.code) &&
      typeof e.message === 'string'
    );
  }
  return false;
}

/** Structural check of an Apps Script reply (Apps Script codes only). Data shape is trusted to the contract. */
export function isAppsScriptEnvelope(x: unknown): x is ApiSuccess<unknown> | (RouteError & { error: { code: ApiErrorCode } }) {
  return isEnvelopeWith(x, API_ERROR_RETRYABLE);
}

/** Structural check of a route handler reply in the browser (route codes, including UPSTREAM_UNAVAILABLE). */
export function isApiEnvelope(x: unknown): x is RouteEnvelope<unknown> {
  return isEnvelopeWith(x, ROUTE_ERROR_HTTP_STATUS);
}

/** HTTP status for a route error, from the contract table ROUTE_ERROR_HTTP_STATUS. */
export function httpStatusFor(code: RouteErrorCode): number {
  return ROUTE_ERROR_HTTP_STATUS[code] ?? 502;
}

/**
 * Classifies a non-200 HTTP reply from Apps Script: 5xx and 429 mean Google is unavailable,
 * anything else (401, 403, 404) is usually a wrong URL or deployment access setting.
 */
export function upstreamHttpErrorCode(status: number): 'UPSTREAM_UNAVAILABLE' | 'INTERNAL' {
  return status >= 500 || status === 429 ? 'UPSTREAM_UNAVAILABLE' : 'INTERNAL';
}

/** Indonesian message for the UI. */
export function describeError(code: RouteErrorCode | 'NETWORK'): string {
  switch (code) {
    case 'RANGE_TOO_LARGE':
      return 'Rentang terlalu besar untuk resolusi ini. Pilih rentang lebih pendek.';
    case 'INVALID_PARAM':
    case 'INVALID_ACTION':
    case 'BAD_REQUEST':
      return 'Permintaan tidak valid.';
    case 'UNAUTHORIZED':
      return 'Server tidak diizinkan mengakses Apps Script. Periksa token di server.';
    case 'LOCK_TIMEOUT':
      return 'Apps Script sedang sibuk. Dicoba lagi otomatis.';
    case 'PAYLOAD_TOO_LARGE':
      return 'Data terlalu besar.';
    case 'UPSTREAM_UNAVAILABLE':
      return 'Apps Script sedang tidak terjangkau. Dicoba lagi otomatis.';
    case 'NETWORK':
      return 'Server riwayat tidak dapat dihubungi.';
    case 'INTERNAL':
      return 'Terjadi galat di server riwayat. Periksa konfigurasi Apps Script.';
  }
}
