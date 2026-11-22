// Single import point for the frozen data contract (package energy-monitor-contract, from ../schema).
export type {
  ActiveSource,
  Alarms,
  ApiError,
  ApiErrorCode,
  ApiMeta,
  ApiResponse,
  RouteError,
  RouteErrorCode,
  ApiSuccess,
  DeviceEvent,
  Downsample,
  EventSeverity,
  EventType,
  EventsResult,
  ExportCsvResult,
  LatestResult,
  MessageKind,
  RangePoint,
  RangeResult,
  ResolvedDownsample,
  Status,
  StoredEvent,
  Telemetry,
} from 'energy-monitor-contract';

export {
  DOWNSAMPLE_BUCKET_S,
  DOWNSAMPLE_VALUES,
  EVENT_SEVERITY,
  EVENT_TYPES,
  SCHEMA_VERSION,
  isValidTopicPrefix,
  kindFromTopic,
  topicsFor,
} from 'energy-monitor-contract/core';

/** Same pattern as common.schema.json device_id. */
export const DEVICE_ID_PATTERN = /^[a-z][a-z0-9-]{2,31}$/;

/** ts bounds from common.schema.json (epoch seconds). */
export const TS_MIN = 1700000000;
export const TS_MAX = 4102444800;
