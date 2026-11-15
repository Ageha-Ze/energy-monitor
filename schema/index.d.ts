import type {
  ApiErrorCode,
  RouteErrorCode,
  DeviceEvent,
  EventSeverity,
  EventType,
  MessageKind,
  PostBody,
  ResolvedDownsample,
  Downsample,
  Status,
  Telemetry,
  ValidationErrorCode,
  ValidationKind,
} from './types.js';

export * from './types.js';

export declare const commonSchema: Record<string, unknown>;
export declare const telemetrySchema: Record<string, unknown> & { $id: string };
export declare const eventSchema: Record<string, unknown> & { $id: string };
export declare const statusSchema: Record<string, unknown> & { $id: string };
export declare const postBodySchema: Record<string, unknown> & { $id: string };

export declare const SCHEMA_VERSION: 1;
export declare const SUPPORTED_SCHEMA_VERSIONS: readonly number[];
export declare const TS_MAX_PAST_S: 900;
export declare const TS_MAX_FUTURE_S: 60;
export declare const MAX_PAYLOAD_BYTES: 1024;
export declare const MAX_POST_BODY_BYTES: number;
export declare const MAX_POST_READINGS: 500;
export declare const MAX_POST_EVENTS: 100;
export declare const TOPIC_PREFIX_PATTERN: RegExp;
export declare const EVENT_TYPES: readonly EventType[];
export declare const EVENT_SEVERITY: Readonly<Record<EventType, EventSeverity>>;
export declare const DOWNSAMPLE_VALUES: readonly Downsample[];
export declare const DOWNSAMPLE_BUCKET_S: Readonly<Record<ResolvedDownsample, number>>;

export declare function isValidTopicPrefix(prefix: unknown): boolean;
export declare function topicsFor(prefix: string): Record<MessageKind, string>;
export declare function kindFromTopic(prefix: string, topic: string): MessageKind | null;

export interface TsWindowError {
  code: 'TS_TOO_OLD' | 'TS_IN_FUTURE';
  message: string;
}
export declare function checkTsWindow(
  ts: number,
  nowS: number,
  opts?: { maxPastS?: number; maxFutureS?: number },
): TsWindowError | null;

export declare function dedupKey(
  kind: 'telemetry' | 'event',
  msg: Pick<Telemetry, 'device_id' | 'boot_id' | 'seq'>,
): string;

export declare function sanitizeCell<T>(value: T): T | string;
export declare function unsanitizeCell<T>(value: T): T | string;
export declare function alignRange(fromTs: number, toTs: number, bucketS: number): { from: number; to: number };

export declare const API_ERROR_RETRYABLE: Readonly<Record<ApiErrorCode, boolean>>;
export declare const ROUTE_ERROR_RETRYABLE: Readonly<Record<RouteErrorCode, boolean>>;
export declare const ROUTE_ERROR_HTTP_STATUS: Readonly<Record<RouteErrorCode, number>>;

interface KindMap {
  telemetry: Telemetry;
  event: DeviceEvent;
  status: Status;
  'post-body': PostBody;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ValidationErrorCode; message: string; errors: unknown[] };

export interface ValidateOptions {
  /** Receipt time, epoch seconds. Default: now. */
  nowS?: number;
  /** Apply ts window (telemetry and event only). Default true. */
  checkTs?: boolean;
}

export interface ContractValidator {
  validate<K extends ValidationKind>(kind: K, msg: unknown, opts?: ValidateOptions): ValidationResult<KindMap[K]>;
  validateRaw<K extends ValidationKind>(
    kind: K,
    raw: string | Uint8Array,
    opts?: ValidateOptions,
  ): ValidationResult<KindMap[K]>;
  ajv: unknown;
}

export declare function createValidator(opts?: { ajv?: unknown }): ContractValidator;
