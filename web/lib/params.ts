// Pure parsing and validation of route handler query parameters (mirrors the Apps Script doGet rules).
import { DEVICE_ID_PATTERN, DOWNSAMPLE_VALUES, EVENT_TYPES, TS_MAX, TS_MIN } from './contract';
import type { Downsample, EventType } from './contract';

export type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

type Query = Pick<URLSearchParams, 'get'>;

export interface RangeParams {
  from?: number;
  to?: number;
  downsample?: Downsample;
  device_id?: string;
}

export interface EventsParams {
  from?: number;
  to?: number;
  type?: EventType[];
  limit?: number;
  device_id?: string;
}

export interface ExportParams {
  kind: 'readings' | 'events';
  from?: number;
  to?: number;
  downsample?: Downsample;
  type?: EventType[];
  device_id?: string;
}

class ParamError extends Error {}

function present(q: Query, name: string): string | undefined {
  const v = q.get(name);
  return v === null || v === '' ? undefined : v;
}

function epoch(q: Query, name: string): number | undefined {
  const raw = present(q, name);
  if (raw === undefined) return undefined;
  if (!/^\d{10}$/.test(raw)) throw new ParamError(`${name} harus integer epoch detik`);
  const n = Number(raw);
  if (n < TS_MIN || n > TS_MAX) throw new ParamError(`${name} di luar rentang waktu yang didukung`);
  return n;
}

function deviceId(q: Query): string | undefined {
  const raw = present(q, 'device_id');
  if (raw === undefined) return undefined;
  if (!DEVICE_ID_PATTERN.test(raw)) throw new ParamError('device_id tidak sesuai pola');
  return raw;
}

function downsample(q: Query): Downsample | undefined {
  const raw = present(q, 'downsample');
  if (raw === undefined) return undefined;
  if (!(DOWNSAMPLE_VALUES as readonly string[]).includes(raw)) {
    throw new ParamError(`downsample harus salah satu dari ${DOWNSAMPLE_VALUES.join(', ')}`);
  }
  return raw as Downsample;
}

function types(q: Query): EventType[] | undefined {
  const raw = present(q, 'type');
  if (raw === undefined) return undefined;
  const list = raw.split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (list.length === 0) return undefined;
  for (const t of list) {
    if (!(EVENT_TYPES as readonly string[]).includes(t)) throw new ParamError(`type tidak dikenal: ${t.slice(0, 40)}`);
  }
  return [...new Set(list)] as EventType[];
}

function checkOrder(from: number | undefined, to: number | undefined): void {
  if (from !== undefined && to !== undefined && from >= to) throw new ParamError('from harus lebih kecil dari to');
}

function wrap<T>(fn: () => T): ParseResult<T> {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof ParamError) return { ok: false, message: e.message };
    throw e;
  }
}

function compact<T extends object>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

export function parseRangeParams(q: Query): ParseResult<RangeParams> {
  return wrap(() => {
    const from = epoch(q, 'from');
    const to = epoch(q, 'to');
    checkOrder(from, to);
    return compact({ from, to, downsample: downsample(q), device_id: deviceId(q) });
  });
}

export function parseEventsParams(q: Query): ParseResult<EventsParams> {
  return wrap(() => {
    const from = epoch(q, 'from');
    const to = epoch(q, 'to');
    checkOrder(from, to);
    let limit: number | undefined;
    const rawLimit = present(q, 'limit');
    if (rawLimit !== undefined) {
      if (!/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 500) {
        throw new ParamError('limit harus integer 1 sampai 500');
      }
      limit = Number(rawLimit);
    }
    return compact({ from, to, type: types(q), limit, device_id: deviceId(q) });
  });
}

export function parseExportParams(q: Query): ParseResult<ExportParams> {
  return wrap(() => {
    const rawKind = present(q, 'kind') ?? 'readings';
    if (rawKind !== 'readings' && rawKind !== 'events') throw new ParamError('kind harus readings atau events');
    const from = epoch(q, 'from');
    const to = epoch(q, 'to');
    checkOrder(from, to);
    const ds = downsample(q);
    const ty = types(q);
    return compact({
      kind: rawKind,
      from,
      to,
      downsample: rawKind === 'readings' ? ds : undefined,
      type: rawKind === 'events' ? ty : undefined,
      device_id: deviceId(q),
    });
  });
}

export function parseLatestParams(q: Query): ParseResult<{ device_id?: string }> {
  return wrap(() => compact({ device_id: deviceId(q) }));
}

/** Serializes parsed params to Apps Script query form (arrays joined by comma). */
export function toQueryRecord(params: object): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join(',') : String(v);
  }
  return out;
}

/** Resolves downsample=auto exactly like Apps Script (docs/data-contract.md action=range). */
export function resolveDownsample(ds: Downsample | undefined, spanS: number): Exclude<Downsample, 'auto'> {
  if (ds !== undefined && ds !== 'auto') return ds;
  if (spanS <= 2 * 3600) return 'raw';
  if (spanS <= 2 * 86400) return '1m';
  if (spanS <= 14 * 86400) return '15m';
  return '1h';
}
