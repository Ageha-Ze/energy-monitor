import type { NextRequest } from 'next/server';
import type { LatestResult } from '@/lib/contract';
import { parseLatestParams, toQueryRecord } from '@/lib/params';
import { appsScriptConfig, callAppsScript, jsonResponse, nowS, paramError } from '@/lib/server/apps-script';
import { demoLatest } from '@/lib/server/demo-api';

const TTL_S = 5;

export async function GET(req: NextRequest): Promise<Response> {
  const parsed = parseLatestParams(req.nextUrl.searchParams);
  const cfg = appsScriptConfig();
  if (!parsed.ok) return paramError(parsed.message, cfg ? 'apps-script' : 'demo');
  if (!cfg) return jsonResponse({ ...demoLatest(nowS()), source: 'demo' }, 2);
  const res = await callAppsScript<LatestResult>(cfg, 'latest', toQueryRecord(parsed.value), TTL_S);
  return jsonResponse({ ...res, source: 'apps-script' }, TTL_S);
}
