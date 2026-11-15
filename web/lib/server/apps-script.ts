import 'server-only';
// Server-only Apps Script client. The token is read from server env and only ever placed in the
// outgoing URL; it is never logged, returned, or exposed to the browser.
import { errorEnvelope, httpStatusFor, isApiEnvelope, type DataSource, type RouteResponse } from '../api';
import type { ApiResponse } from '../contract';
import { TtlCache } from '../ttl-cache';

export type AppsScriptAction = 'latest' | 'range' | 'events' | 'export_csv';

interface AppsScriptConfig {
  url: string;
  token: string;
}

const TIMEOUT_MS = 20_000;
const cache = new TtlCache<ApiResponse<unknown>>(300);

/** null means not configured: route handlers fall back to demo data. */
export function appsScriptConfig(): AppsScriptConfig | null {
  const url = process.env.APPS_SCRIPT_URL?.trim() ?? '';
  const token = process.env.APPS_SCRIPT_TOKEN?.trim() ?? '';
  if (url === '' || token === '') return null;
  if (!/^https?:\/\//.test(url)) return null;
  return { url, token };
}

export function nowS(): number {
  return Math.floor(Date.now() / 1000);
}

function cacheKey(action: string, params: Record<string, string>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return `${action}?${sorted}`;
}

/**
 * Calls doGet. Successful replies are cached for ttlS seconds; errors are never cached.
 * Network failures and malformed replies become an INTERNAL envelope with retryable true.
 */
export async function callAppsScript<T>(
  cfg: AppsScriptConfig,
  action: AppsScriptAction,
  params: Record<string, string>,
  ttlS: number,
): Promise<ApiResponse<T>> {
  const key = cacheKey(action, params);
  const hit = cache.get(key, Date.now());
  if (hit) return hit as ApiResponse<T>;

  const url = new URL(cfg.url);
  url.searchParams.set('action', action);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('token', cfg.token);

  let body: unknown;
  try {
    // Apps Script answers with a 302 to googleusercontent.com; fetch follows it by default.
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) {
      console.warn(`[apps-script] ${action}: HTTP ${res.status}`);
      return errorEnvelope('INTERNAL', `Apps Script menjawab HTTP ${res.status}`, true, nowS());
    }
    body = await res.json();
  } catch (e) {
    // Log only the error name: the URL contains the token.
    console.warn(`[apps-script] ${action}: ${e instanceof Error ? e.name : 'error'}`);
    return errorEnvelope('INTERNAL', 'Apps Script tidak dapat dihubungi', true, nowS());
  }

  if (!isApiEnvelope(body)) {
    console.warn(`[apps-script] ${action}: respons bukan format kontrak`);
    return errorEnvelope('INTERNAL', 'Respons Apps Script tidak sesuai kontrak', true, nowS());
  }
  if (body.ok) cache.set(key, body, ttlS * 1000, Date.now());
  return body as ApiResponse<T>;
}

/** JSON response with a status derived from the envelope and a short CDN cache for successes. */
export function jsonResponse<T>(body: RouteResponse<T>, cacheS: number): Response {
  const status = body.ok ? 200 : httpStatusFor(body.error.code);
  const headers: Record<string, string> = {
    'cache-control':
      body.ok && cacheS > 0
        ? `public, max-age=0, s-maxage=${cacheS}, stale-while-revalidate=${cacheS * 2}`
        : 'no-store',
  };
  return Response.json(body, { status, headers });
}

export function paramError(message: string, source: DataSource): Response {
  return jsonResponse({ ...errorEnvelope('INVALID_PARAM', message, false, nowS()), source }, 0);
}
