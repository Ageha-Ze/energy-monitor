import type { EventSeverity, EventType } from './contract';

export const EVENT_LABEL: Record<EventType, string> = {
  mcb_trip: 'MCB trip',
  mcb_restored: 'MCB terhubung',
  fan_on: 'Kipas ON',
  fan_off: 'Kipas OFF',
  fan_blocked: 'Kipas terhalang',
  fan_blocked_cleared: 'Kipas normal',
  room_hot: 'Rack panas',
  room_hot_cleared: 'Rack normal',
  pzem_alarm: 'Alarm PZEM',
  pzem_alarm_cleared: 'Alarm PZEM normal',
};

export const SEVERITY_LABEL: Record<EventSeverity, string> = {
  info: 'Info',
  warning: 'Peringatan',
  critical: 'Kritis',
};

export function roomLabel(room: number | null): string {
  return room === null ? 'Panel' : `Rack ${room}`;
}
