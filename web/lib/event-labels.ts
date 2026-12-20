// Indonesian labels and client-side filtering for contract events.
import { EVENT_TYPES } from 'energy-monitor-contract/core';
import type { EventSeverity, EventType, PanelEvent } from 'energy-monitor-contract';

export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  mcb_trip: 'MCB trip',
  mcb_restored: 'MCB terhubung kembali',
  fan_on: 'Relay kipas menyala',
  fan_off: 'Relay kipas mati',
  fan_blocked: 'Kipas terhalang MCB',
  fan_blocked_cleared: 'Kipas tidak lagi terhalang',
  room_hot: 'Ruang panas',
  room_hot_cleared: 'Suhu ruang normal kembali',
  pzem_alarm: 'Alarm PZEM aktif',
  pzem_alarm_cleared: 'Alarm PZEM normal kembali',
};

export const SEVERITY_LABEL: Record<EventSeverity, string> = { info: 'Info', warning: 'Peringatan', critical: 'Kritis' };
export const SEVERITIES: readonly EventSeverity[] = ['info', 'warning', 'critical'];
export const ALL_EVENT_TYPES: readonly EventType[] = EVENT_TYPES;

export function roomLabel(room: number | null): string {
  return room === null ? 'Panel' : `Ruang ${room}`;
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
