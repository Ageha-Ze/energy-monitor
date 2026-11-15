// Response envelope helpers shared by route handlers and the browser client.
import { SCHEMA_VERSION, type ApiErrorCode, type ApiResponse } from './contract';

/** Where the route handler got its data. Web-internal, not part of the contract. */
export type DataSource = 'apps-script' | 'demo';

export type RouteResponse<T> = ApiResponse<T> & { source: DataSource };

const ERROR_CODES: readonly ApiErrorCode[] = [
  'UNAUTHORIZED',
  'BAD_REQUEST',
  'PAYLOAD_TOO_LARGE',
  'INVALID_ACTION',
  'INVALID_PARAM',
  'RANGE_TOO_LARGE',
  'LOCK_TIMEOUT',
  'INTERNAL',
];

export function errorEnvelope(
  code: ApiErrorCode,
  message: string,
  retryable: boolean,
  nowS: number,
): ApiResponse<never> {
  return {
    ok: false,
    error: { code, message, retryable },
    meta: { schema_version: SCHEMA_VERSION, server_ts: nowS, cached: false },
  };
}

/** Structural check of an Apps Script reply. Data payload shape is trusted to the contract. */
export function isApiEnvelope(x: unknown): x is ApiResponse<unknown> {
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
      (ERROR_CODES as readonly string[]).includes(e.code) &&
      typeof e.message === 'string'
    );
  }
  return false;
}

/**
 * HTTP status the route handler uses for a contract error. Apps Script always answers 200,
 * but the browser benefits from real status codes. Server-side misconfiguration maps to 5xx.
 */
export function httpStatusFor(code: ApiErrorCode): number {
  switch (code) {
    case 'INVALID_PARAM':
    case 'INVALID_ACTION':
    case 'BAD_REQUEST':
      return 400;
    case 'RANGE_TOO_LARGE':
    case 'PAYLOAD_TOO_LARGE':
      return 413;
    case 'LOCK_TIMEOUT':
      return 503;
    case 'UNAUTHORIZED':
    case 'INTERNAL':
      return 502;
  }
}

/** Indonesian message for the UI. */
export function describeError(code: ApiErrorCode | 'NETWORK'): string {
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
    case 'NETWORK':
      return 'Server riwayat tidak dapat dihubungi.';
    case 'INTERNAL':
      return 'Terjadi galat di server riwayat.';
  }
}
