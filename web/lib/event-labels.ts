// Indonesian labels and client-side filtering for contract events.
import { EVENT_TYPES } from 'energy-monitor-contract/core';
import type { EventSeverity, EventType, PanelEvent } from 'energy-monitor-contract';

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  mcb_trip: 'CB01 terputus',
  mcb_restored: 'CB01 terhubung',
  fan_on: 'Kipas menyala',
  fan_off: 'Kipas mati',
  fan_blocked: 'Kipas terhalang',
  fan_blocked_cleared: 'Kipas normal',
  room_hot: 'Rack panas',
  room_hot_cleared: 'Rack normal',
  pzem_alarm: 'Alarm PZEM',
  pzem_alarm_cleared: 'Alarm PZEM normal',
  pln_down: 'PLN padam',
  pln_restored: 'PLN kembali',
  sensor_fault: 'Sensor bermasalah',
  sensor_restored: 'Sensor normal',
};

export const SEVERITY_LABEL: Record<EventSeverity, string> = { info: 'Info', warning: 'Peringatan', critical: 'Kritis' };
export const SEVERITIES: readonly EventSeverity[] = ['info', 'warning', 'critical'];
export const ALL_EVENT_TYPES: readonly EventType[] = EVENT_TYPES;

export function roomLabel(room: number | null): string {
  return room === null ? 'Panel' : `Rack ${room}`;
}

export interface EventFilter {
  type: EventType | 'all';
  /** 'panel' = events without a room */
  room: 1 | 2 | 3 | 'panel' | 'all';
  severity: EventSeverity | 'all';
}

export const NO_FILTER: EventFilter = { type: 'all', room: 'all', severity: 'all' };

export function filterEvents(events: readonly PanelEvent[], f: EventFilter): PanelEvent[] {
  return events.filter(
    (e) =>
      (f.type === 'all' || e.type === f.type) &&
      (f.severity === 'all' || e.severity === f.severity) &&
      (f.room === 'all' || (f.room === 'panel' ? e.room === null : e.room === f.room)),
  );
}

export function eventKey(e: PanelEvent): string {
  return `${e.ts_wib}|${e.type}|${e.room ?? ''}`;
}

/** Event detail text from the contract still says "ruang"; the UI says "rack". Whole word only, case of the first letter kept. */
export function displayDetail(text: string): string {
  return text.replace(/\bruang\b/gi, (m) => (m === 'RUANG' ? 'RACK' : m[0] === 'R' ? 'Rack' : 'rack'));
}
