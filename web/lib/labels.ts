import type { EventSeverity, EventType } from './contract';

export const EVENT_LABEL: Record<EventType, string> = {
  mcb_trip: 'MCB trip',
  mcb_restored: 'MCB terhubung kembali',
  fan_on: 'Kipas diperintah menyala',
  fan_off: 'Kipas diperintah mati',
  fan_blocked: 'Kipas terhalang',
  fan_blocked_cleared: 'Kipas terhalang selesai',
  room_hot: 'Ruang panas',
  room_hot_cleared: 'Ruang panas selesai',
  pzem_alarm: 'Alarm PZEM',
  pzem_alarm_cleared: 'Alarm PZEM selesai',
};

export const SEVERITY_LABEL: Record<EventSeverity, string> = {
  info: 'Info',
  warning: 'Peringatan',
  critical: 'Kritis',
};

export function roomLabel(room: number | null): string {
  return room === null ? 'Panel' : `Ruang ${room}`;
}
