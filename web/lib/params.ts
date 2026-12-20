// Parsing and validation of route handler query parameters. Mirrors the Apps Script v2 doGet rules
// (docs/data-contract.md, "API Apps Script") so obvious mistakes never leave our server.
import {
  DOWNSAMPLE_BUCKET_S,
  DOWNSAMPLE_VALUES,
  MAX_EVENT_LIMIT,
  MAX_RANGE_ROWS,
  MAX_RANGE_S,
  resolveResolution,
} from 'energy-monitor-contract/core';
import type { Downsample, ResolvedDownsample } from 'energy-monitor-contract';

/** Raw readings arrive about every 5 s (EXPECTED_INTERVAL_S); used only to estimate row counts. */
const RAW_INTERVAL_S = 5;

/** Epoch bounds accepted from clients: 2001-09-09 to 2100-01-01. */
export const EPOCH_MIN = 1_000_000_000;
export const EPOCH_MAX = 4_102_444_800;

export type ParamErrorCode = 'INVALID_PARAM' | 'RANGE_TOO_LARGE';
export type ParseResult<T> = { ok: true; value: T } | { ok: false; code: ParamErrorCode; message: string };

type Query = Pick<URLSearchParams, 'get'>;

export interface RangeParams {
  from: number;
  to: number;
  resolution?: Downsample;
}

export interface EventsParams {
  from?: number;
  to?: number;
  limit?: number;
}

export interface ExportParams {
  kind: 'readings' | 'events';
  from: number;
  to: number;
  resolution?: Downsample;
}

class ParamError extends Error {
  constructor(
    message: string,
    readonly code: ParamErrorCode = 'INVALID_PARAM',
  ) {
    super(message);
  }
}

function present(q: Query, name: string): string | undefined {
  const v = q.get(name);
  return v === null || v === '' ? undefined : v;
}

function epoch(q: Query, name: string, required: boolean): number | undefined {
  const raw = present(q, name);
  if (raw === undefined) {
    if (required) throw new ParamError(`${name} wajib diisi`);
    return undefined;
  }
  if (!/^\d{1,10}$/.test(raw)) throw new ParamError(`${name} harus integer epoch detik`);
  const n = Number(raw);
  if (n < EPOCH_MIN || n > EPOCH_MAX) throw new ParamError(`${name} di luar rentang waktu yang didukung`);
  return n;
}

function resolution(q: Query): Downsample | undefined {
  const raw = present(q, 'resolution');
  if (raw === undefined) return undefined;
  if (!(DOWNSAMPLE_VALUES as readonly string[]).includes(raw)) {
    throw new ParamError(`resolution harus salah satu dari ${DOWNSAMPLE_VALUES.join(', ')}`);
  }
  return raw as Downsample;
}

function checkOrder(from: number | undefined, to: number | undefined): void {
  if (from !== undefined && to !== undefined && from >= to) throw new ParamError('from harus lebih kecil dari to');
}

function checkSpan(from: number | undefined, to: number | undefined): void {
  if (from !== undefined && to !== undefined && to - from > MAX_RANGE_S) {
    throw new ParamError('rentang melebihi 90 hari', 'RANGE_TOO_LARGE');
  }
}

/** Rejects readings ranges Apps Script would refuse anyway: over 90 days, or too many bucket rows. */
function checkReadingsSize(from: number, to: number, res: Downsample | undefined): void {
  checkSpan(from, to);
  const resolved = resolveResolution(res, from, to);
  const rows = estimateRows(from, to, res);
  // Raw counts are only an estimate (irregular intervals), so Apps Script decides for raw.
  if (resolved !== 'raw' && rows > MAX_RANGE_ROWS) {
    throw new ParamError(`perkiraan ${rows} baris melebihi ${MAX_RANGE_ROWS}`, 'RANGE_TOO_LARGE');
  }
}

function wrap<T>(fn: () => T): ParseResult<T> {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof ParamError) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
}

function compact<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

/** Resolution that Apps Script will use (contract resolveResolution). */
export function effectiveResolution(res: Downsample | undefined, from: number, to: number): ResolvedDownsample {
  return resolveResolution(res, from, to);
}

/** Estimated row count of a readings request after bucket alignment. Raw assumes one row per 5 s. */
export function estimateRows(from: number, to: number, res: Downsample | undefined): number {
  const bucket = DOWNSAMPLE_BUCKET_S[resolveResolution(res, from, to)];
  if (bucket === 0) return Math.ceil((to - from) / RAW_INTERVAL_S);
  return Math.ceil(to / bucket) - Math.floor(from / bucket);
}

export function parseRangeParams(q: Query): ParseResult<RangeParams> {
  return wrap(() => {
    const from = epoch(q, 'from', true) as number;
    const to = epoch(q, 'to', true) as number;
    checkOrder(from, to);
    const res = resolution(q);
    checkReadingsSize(from, to, res);
    return compact({ from, to, resolution: res });
  });
}

export function parseEventsParams(q: Query): ParseResult<EventsParams> {
  return wrap(() => {
    const from = epoch(q, 'from', false);
    const to = epoch(q, 'to', false);
    checkOrder(from, to);
    checkSpan(from, to);
    let limit: number | undefined;
    const rawLimit = present(q, 'limit');
    if (rawLimit !== undefined) {
      if (!/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > MAX_EVENT_LIMIT) {
        throw new ParamError(`limit harus integer 1 sampai ${MAX_EVENT_LIMIT}`);
      }
      limit = Number(rawLimit);
    }
    return compact({ from, to, limit });
  });
}

export function parseExportParams(q: Query): ParseResult<ExportParams> {
  return wrap(() => {
    const rawKind = present(q, 'kind') ?? 'readings';
    if (rawKind !== 'readings' && rawKind !== 'events') throw new ParamError('kind harus readings atau events');
    const from = epoch(q, 'from', true) as number;
    const to = epoch(q, 'to', true) as number;
    checkOrder(from, to);
    // resolution only applies to readings; it is ignored (not an error) for events.
    const res = rawKind === 'readings' ? resolution(q) : undefined;
    if (rawKind === 'readings') checkReadingsSize(from, to, res);
    else checkSpan(from, to);
    return compact({ kind: rawKind, from, to, resolution: res });
  });
}

/** Serializes parsed params to the Apps Script query form. */
export function toQueryRecord(params: object): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    out[k] = String(v);
  }
  return out;
}
