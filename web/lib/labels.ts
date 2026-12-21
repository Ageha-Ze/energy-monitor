import type { EventSeverity, EventType } from './contract';

export const EVENT_LABEL: Record<EventType, string> = {
  mcb_trip: 'MCB trip',
  mcb_restored: 'MCB terhubung',
  fan_on: 'Relay kipas ON',
  fan_off: 'Relay kipas OFF',
  fan_blocked: 'Kipas terhalang',
  fan_blocked_cleared: 'Kipas normal',
  room_hot: 'Ruang panas',
  room_hot_cleared: 'Ruang normal',
  pzem_alarm: 'Alarm PZEM',
  pzem_alarm_cleared: 'Alarm PZEM normal',
};

export const SEVERITY_LABEL: Record<EventSeverity, string> = {
  info: 'Info',
  warning: 'Peringatan',
  critical: 'Kritis',
};

export function roomLabel(room: number | null): string {
  return room === null ? 'Panel' : `Ruang ${room}`;
}
