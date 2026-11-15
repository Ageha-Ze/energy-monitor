import type { NextRequest } from 'next/server';
import type { RangeResult } from '@/lib/contract';
import { parseRangeParams, resolveDownsample, toQueryRecord } from '@/lib/params';
import { appsScriptConfig, callAppsScript, jsonResponse, nowS, paramError } from '@/lib/server/apps-script';
import { demoRangeResponse } from '@/lib/server/demo-api';

export async function GET(req: NextRequest): Promise<Response> {
  const parsed = parseRangeParams(req.nextUrl.searchParams);
  const cfg = appsScriptConfig();
  if (!parsed.ok) return paramError(parsed.message, cfg ? 'apps-script' : 'demo');
  const p = parsed.value;
  const now = nowS();
  if (!cfg) return jsonResponse({ ...demoRangeResponse(p, now), source: 'demo' }, 5);

  // Cache follows the Apps Script guidance: fine resolutions change often, coarse ones rarely.
  const to = p.to ?? now;
  const ds = resolveDownsample(p.downsample, to - (p.from ?? to - 3600));
  const ttl = ds === 'raw' || ds === '1m' ? 10 : 60;
  const res = await callAppsScript<RangeResult>(cfg, 'range', toQueryRecord(p), ttl);
  return jsonResponse({ ...res, source: 'apps-script' }, ttl);
}
