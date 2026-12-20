import type { LatestData } from 'energy-monitor-contract';
import { appsScriptConfig, callAppsScript, jsonResponse, nowS } from '@/lib/server/apps-script';
import { demoLatest } from '@/lib/server/demo-api';

const TTL_S = 5;

export async function GET(): Promise<Response> {
  const cfg = appsScriptConfig();
  if (!cfg) return jsonResponse({ ...demoLatest(nowS()), source: 'demo' }, 2);
  const res = await callAppsScript<LatestData>(cfg, 'latest', {}, TTL_S);
  return jsonResponse({ ...res, source: 'apps-script' }, TTL_S);
}
