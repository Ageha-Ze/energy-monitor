import type { NextRequest } from 'next/server';
import type { EventsResult } from '@/lib/contract';
import { parseEventsParams, toQueryRecord } from '@/lib/params';
import { appsScriptConfig, callAppsScript, jsonResponse, nowS, paramError } from '@/lib/server/apps-script';
import { demoEventsResponse } from '@/lib/server/demo-api';

const TTL_S = 10;

export async function GET(req: NextRequest): Promise<Response> {
  const parsed = parseEventsParams(req.nextUrl.searchParams);
  const cfg = appsScriptConfig();
  if (!parsed.ok) return paramError(parsed.message, cfg ? 'apps-script' : 'demo');
  if (!cfg) return jsonResponse({ ...demoEventsResponse(parsed.value, nowS()), source: 'demo' }, 5);
  const res = await callAppsScript<EventsResult>(cfg, 'events', toQueryRecord(parsed.value), TTL_S);
  return jsonResponse({ ...res, source: 'apps-script' }, TTL_S);
}
