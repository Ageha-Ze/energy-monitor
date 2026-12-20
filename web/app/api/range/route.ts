import type { NextRequest } from 'next/server';
import type { RangeData } from 'energy-monitor-contract';
import { effectiveResolution, parseRangeParams, toQueryRecord } from '@/lib/params';
import { appsScriptConfig, callAppsScript, jsonResponse, nowS } from '@/lib/server/apps-script';
import { demoRangeResponse } from '@/lib/server/demo-api';
import { paramFailure } from '@/lib/server/route-helpers';

export async function GET(req: NextRequest): Promise<Response> {
  const parsed = parseRangeParams(req.nextUrl.searchParams);
  const cfg = appsScriptConfig();
  if (!parsed.ok) return paramFailure(parsed.code, parsed.message, !cfg);
  const p = parsed.value;
  if (!cfg) return jsonResponse({ ...demoRangeResponse(p, nowS()), source: 'demo' }, 5);

  // Fine resolutions change often, coarse ones rarely.
  const res = effectiveResolution(p.resolution, p.from, p.to);
  const ttl = res === 'raw' || res === '1m' ? 10 : 60;
  const out = await callAppsScript<RangeData>(cfg, 'range', toQueryRecord(p), ttl);
  return jsonResponse({ ...out, source: 'apps-script' }, ttl);
}
