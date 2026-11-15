import 'server-only';
// Demo responses in the same envelope as Apps Script, used when APPS_SCRIPT_URL or APPS_SCRIPT_TOKEN is empty.
import { errorEnvelope, type RouteEnvelope } from '../api';
import { DOWNSAMPLE_BUCKET_S, SCHEMA_VERSION, type ApiSuccess, type Downsample } from '../contract';
import { DEMO_DEVICE_ID, demoEvents, demoRange, demoTelemetryAt } from '../demo';
import type { EventsParams, ExportParams, RangeParams } from '../params';
import { resolveDownsample } from '../params';
import { eventsCsv, exportFilename, readingsCsv } from '../csv';
import type { EventsResult, ExportCsvResult, LatestResult, RangeResult } from '../contract';

const MAX_RANGE_POINTS = 6000;
const MAX_CSV_ROWS = 50_000;

function ok<T>(data: T, now: number): ApiSuccess<T> {
  return { ok: true, data, meta: { schema_version: SCHEMA_VERSION, server_ts: now, cached: false } };
}

function window(from: number | undefined, to: number | undefined, now: number, defaultSpan: number) {
  const t = to ?? now;
  return { from: from ?? t - defaultSpan, to: t };
}

function pointCount(from: number, to: number, ds: Exclude<Downsample, 'auto'>): number {
  const b = DOWNSAMPLE_BUCKET_S[ds];
  return b === 0 ? Math.ceil((to - from) / 2) : Math.ceil((to - from) / b);
}

export function demoLatest(now: number): RouteEnvelope<LatestResult> {
  const ts = Math.floor(now / 2) * 2;
  return ok({ reading: demoTelemetryAt(ts), received_at: ts + 1 }, now);
}

export function demoRangeResponse(p: RangeParams, now: number): RouteEnvelope<RangeResult> {
  const { from, to } = window(p.from, p.to, now, 3600);
  if (from >= to) return errorEnvelope('INVALID_PARAM', 'from harus lebih kecil dari to', false, now);
  const ds = resolveDownsample(p.downsample, to - from);
  if (pointCount(from, to, ds) > MAX_RANGE_POINTS) {
    return errorEnvelope('RANGE_TOO_LARGE', 'jumlah titik melebihi 6000', false, now);
  }
  return ok(demoRange(from, to, ds, now), now);
}

export function demoEventsResponse(p: EventsParams, now: number): RouteEnvelope<EventsResult> {
  const limit = p.limit ?? 100;
  const events = demoEvents(p.from, p.to ?? now + 1, limit, p.type);
  return ok({ events, has_more: events.length === limit }, now);
}

export function demoExportResponse(p: ExportParams, now: number): RouteEnvelope<ExportCsvResult> {
  const { from, to } = window(p.from, p.to, now, 86400);
  if (from >= to) return errorEnvelope('INVALID_PARAM', 'from harus lebih kecil dari to', false, now);
  if (p.kind === 'events') {
    const events = demoEvents(from, to, MAX_CSV_ROWS, p.type);
    return ok(
      { filename: exportFilename('events', p.device_id ?? 'all', from, to), content_type: 'text/csv', rows: events.length, csv: eventsCsv(events) },
      now,
    );
  }
  const ds = resolveDownsample(p.downsample, to - from);
  if (pointCount(from, to, ds) > MAX_CSV_ROWS) {
    return errorEnvelope('RANGE_TOO_LARGE', 'jumlah baris melebihi 50000', false, now);
  }
  const range = demoRange(from, to, ds, now);
  return ok(
    {
      filename: exportFilename('readings', DEMO_DEVICE_ID, from, to),
      content_type: 'text/csv',
      rows: range.points.length,
      csv: readingsCsv(DEMO_DEVICE_ID, range.points),
    },
    now,
  );
}
