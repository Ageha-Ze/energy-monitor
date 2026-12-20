import type { NextRequest } from 'next/server';
import type { ExportCsvData } from 'energy-monitor-contract';
import type { RouteEnvelope } from '@/lib/api';
import { exportFilename, safeFilename } from '@/lib/csv';
import { parseExportParams, toQueryRecord } from '@/lib/params';
import { appsScriptConfig, callAppsScript, jsonResponse, nowS } from '@/lib/server/apps-script';
import { demoExportResponse } from '@/lib/server/demo-api';
import { paramFailure } from '@/lib/server/route-helpers';

// Turns the JSON-wrapped CSV from Apps Script into a file download. Errors stay JSON.
export async function GET(req: NextRequest): Promise<Response> {
  const parsed = parseExportParams(req.nextUrl.searchParams);
  const cfg = appsScriptConfig();
  const source = cfg ? 'apps-script' : 'demo';
  if (!parsed.ok) return paramFailure(parsed.code, parsed.message, !cfg);
  const p = parsed.value;

  const res: RouteEnvelope<ExportCsvData> = cfg
    ? await callAppsScript<ExportCsvData>(cfg, 'export_csv', toQueryRecord(p), 0)
    : demoExportResponse(p, nowS());

  if (!res.ok) return jsonResponse({ ...res, source }, 0);
  if (typeof res.data?.csv !== 'string') {
    return jsonResponse(
      {
        ok: false,
        error: { code: 'INTERNAL', message: 'Respons export_csv tanpa isi CSV', retryable: true },
        meta: res.meta,
        source,
      },
      0,
    );
  }
  const filename = safeFilename(res.data.filename || exportFilename(p.kind, p.from, p.to));
  return new Response(res.data.csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
      'x-data-source': source,
      'x-export-rows': String(res.data.rows ?? ''),
    },
  });
}
