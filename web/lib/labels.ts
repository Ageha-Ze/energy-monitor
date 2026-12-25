import type { EventSeverity, EventType } from './contract';

export const EVENT_LABEL: Record<EventType, string> = {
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

export const SEVERITY_LABEL: Record<EventSeverity, string> = {
  info: 'Info',
  warning: 'Peringatan',
  critical: 'Kritis',
};

export function roomLabel(room: number | null): string {
  return room === null ? 'Panel' : `Rack ${room}`;
}
