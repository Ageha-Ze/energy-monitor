import type { ActiveSource, EventSeverity, EventType } from './contract';

export const EVENT_LABEL: Record<EventType, string> = {
  boot: 'Perangkat menyala',
  ats_transfer: 'ATS pindah sumber',
  utility_down: 'PLN padam',
  utility_restored: 'PLN pulih',
  battery_low: 'Baterai lemah',
  battery_low_cleared: 'Baterai lemah selesai',
  battery_critical: 'Baterai kritis',
  battery_critical_cleared: 'Baterai kritis selesai',
};

export const SEVERITY_LABEL: Record<EventSeverity, string> = {
  info: 'Info',
  warning: 'Peringatan',
  critical: 'Kritis',
};

export const SOURCE_LABEL: Record<ActiveSource, string> = {
  utility: 'PLN (adaptor)',
  battery: 'Baterai',
};
