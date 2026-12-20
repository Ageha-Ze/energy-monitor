import 'server-only';
import { errorEnvelope } from '../api';
import type { ParamErrorCode } from '../params';
import { jsonResponse, nowS } from './apps-script';

/** Parameter validation failure as a contract error response (400, or 413 for RANGE_TOO_LARGE). */
export function paramFailure(code: ParamErrorCode, message: string, demo: boolean): Response {
  return jsonResponse({ ...errorEnvelope(code, message, false, nowS()), source: demo ? 'demo' : 'apps-script' }, 0);
}
