import type { NextRequest } from 'next/server';
import type { EventsData } from 'energy-monitor-contract';
import { parseEventsParams, toQueryRecord } from '@/lib/params';
import { appsScriptConfig, callAppsScript, jsonResponse, nowS } from '@/lib/server/apps-script';
import { demoEventsResponse } from '@/lib/server/demo-api';
import { paramFailure } from '@/lib/server/route-helpers';

const TTL_S = 10;

export async function GET(req: NextRequest): Promise<Response> {
  const parsed = parseEventsParams(req.nextUrl.searchParams);
  const cfg = appsScriptConfig();
  if (!parsed.ok) return paramFailure(parsed.code, parsed.message, !cfg);
  if (!cfg) return jsonResponse({ ...demoEventsResponse(parsed.value, nowS()), source: 'demo' }, 5);
  const res = await callAppsScript<EventsData>(cfg, 'events', toQueryRecord(parsed.value), TTL_S);
  return jsonResponse({ ...res, source: 'apps-script' }, TTL_S);
}
