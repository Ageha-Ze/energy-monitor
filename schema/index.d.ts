import type {
  ApiErrorCode, RouteErrorCode, Downsample, ResolvedDownsample, EventSeverity, EventType,
  GatewayTelemetry, NormalizeResult, PanelEvent, Reading, Room, ValidationErrorCode, ValidationKind,
  EventState, Nullable, Bit, EpochSeconds, PostBody, Reading1m, StoredEvent,
} from './types.js';

export * from './types.js';

export declare const gatewayTelemetrySchema: Record<string, unknown> & { $id: string };
export declare const postBodySchema: Record<string, unknown> & { $id: string };
export declare const readingSchema: Record<string, unknown> & { $id: string };
export declare const eventSchema: Record<string, unknown> & { $id: string };

export declare const SCHEMA_VERSION: 2;
export declare const FAN_ON_C: 36;
export declare const FAN_OFF_C: 35;
export declare const HOT_ON_C: 36;
export declare const HOT_OFF_C: 35;
export declare const PLN_MIN_V: 50;
export declare const PLN_DOWN_READINGS: 5;
export declare const SENSOR_MIN_C: 10;
export declare function isSensorBad(t: number | null | undefined): boolean;
export declare const DEFAULT_TOPIC: 'datacenter/panel/smart_edge_module/telemetry';
export declare const DEFAULT_WS_URL: 'wss://broker.emqx.io:8084/mqtt';
export declare const EXPECTED_INTERVAL_S: 5;
export declare const STALE_AFTER_S: 30;
export declare const TS_MAX_FUTURE_S: 60;
export declare const POST_MAX_PAST_S: number;
export declare const MAX_POST_ITEMS: 200;
export declare const MAX_PAYLOAD_BYTES: 4096;
export declare const MAX_POST_BODY_BYTES: number;
export declare const FROZEN_MIN_SPAN_S: 120;
export declare const WIB_OFFSET_S: 25200;
export declare const ROOMS: readonly Readonly<Room>[];
export declare const DOWNSAMPLE_VALUES: readonly Downsample[];
export declare const DOWNSAMPLE_BUCKET_S: Readonly<Record<ResolvedDownsample, number>>;
export declare const MAX_RANGE_S: number;
export declare const MAX_RANGE_ROWS: 20000;
export declare const DEFAULT_EVENT_LIMIT: 200;
export declare const MAX_EVENT_LIMIT: 500;
export declare const EVENT_TYPES: readonly EventType[];
export declare const EVENT_SEVERITY: Readonly<Record<EventType, EventSeverity>>;
export declare const READING_COLUMNS: readonly string[];
export declare const READING_1M_COLUMNS: readonly string[];
export declare const EVENT_COLUMNS: readonly string[];
export declare const SHEET_NAMES: Readonly<{ readings: 'readings'; readings_1m: 'readings_1m'; events: 'events' }>;

export declare function parseWibTimestamp(text: unknown): EpochSeconds | null;
export declare function formatWib(epochS: EpochSeconds): string;
export interface TsWindowError {
  code: 'TS_TOO_OLD' | 'TS_IN_FUTURE';
  message: string;
}
export declare function checkTsWindow(
  ts: EpochSeconds,
  nowS: EpochSeconds,
  opts?: { maxPastS?: number; maxFutureS?: number },
): TsWindowError | null;

export declare function effectiveFan(k: Bit, mcb: Bit): Bit;
export declare function dedupKey(reading: Pick<Reading, 'ts_wib'>): string;

export interface NormalizeOptions {
  /** Waktu terima, epoch detik. Default: sekarang. */
  nowS?: number;
  /** Periksa jendela waktu. Default true. */
  checkTs?: boolean;
}
export declare function normalizeGatewayPayload(raw: unknown, opts?: NormalizeOptions): NormalizeResult;
export declare function normalizeGatewayRaw(raw: string | Uint8Array, opts?: NormalizeOptions): NormalizeResult;
export declare function normalizePostBody(
  body: unknown,
  opts?: NormalizeOptions,
):
  | { ok: true; results: NormalizeResult[] }
  | { ok: false; code: 'SCHEMA_INVALID'; errors: { path: string; message: string }[] };

export declare function isFrozen(readings: readonly Reading[], minSpanS?: number): boolean;
export declare function initialEventState(reading: Reading): EventState;
export declare function deriveEvents(
  prev: Reading | null,
  curr: Reading,
  state?: EventState | null,
): { events: PanelEvent[]; state: EventState };

export declare function resolveResolution(
  requested: Downsample | undefined,
  fromS: EpochSeconds,
  toS: EpochSeconds,
): ResolvedDownsample;
export declare function alignRange(fromTs: number, toTs: number, bucketS: number): { from: number; to: number };

export declare function sanitizeCell<T>(value: T): T | string;
export declare function unsanitizeCell<T>(value: T): T | string;

export declare const API_ERROR_RETRYABLE: Readonly<Record<ApiErrorCode, boolean>>;
export declare const ROUTE_ERROR_RETRYABLE: Readonly<Record<RouteErrorCode, boolean>>;
export declare const ROUTE_ERROR_HTTP_STATUS: Readonly<Record<RouteErrorCode, number>>;

interface KindMap {
  gateway: GatewayTelemetry;
  'post-body': PostBody;
  reading: Reading;
  event: PanelEvent;
}
export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ValidationErrorCode; message: string; errors: unknown[] };
export interface ValidateOptions {
  nowS?: number;
  checkTs?: boolean;
}
export interface ContractValidator {
  validate<K extends ValidationKind>(kind: K, msg: unknown, opts?: ValidateOptions): ValidationResult<KindMap[K]>;
  validateRaw<K extends ValidationKind>(kind: K, raw: string | Uint8Array, opts?: ValidateOptions): ValidationResult<KindMap[K]>;
  ajv: unknown;
}
export declare function createValidator(opts?: { ajv?: unknown }): ContractValidator;
