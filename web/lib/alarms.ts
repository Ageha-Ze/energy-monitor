// Alarm history derived from the event log: each alarm raise and clear, with duration when paired.
import type { EventSeverity, EventType, StoredEvent } from './contract';
import { eventKey } from './live';

export type AlarmKind = 'utility_down' | 'battery_low' | 'battery_critical';
export type AlarmPhase = 'raised' | 'cleared';

const ALARM_EVENTS: Partial<Record<EventType, { alarm: AlarmKind; phase: AlarmPhase }>> = {
  utility_down: { alarm: 'utility_down', phase: 'raised' },
  utility_restored: { alarm: 'utility_down', phase: 'cleared' },
  battery_low: { alarm: 'battery_low', phase: 'raised' },
  battery_low_cleared: { alarm: 'battery_low', phase: 'cleared' },
  battery_critical: { alarm: 'battery_critical', phase: 'raised' },
  battery_critical_cleared: { alarm: 'battery_critical', phase: 'cleared' },
};

export const ALARM_TITLE: Record<AlarmKind, string> = {
  utility_down: 'PLN padam',
  battery_low: 'Baterai lemah',
  battery_critical: 'Baterai kritis',
};

/** Severity of the alarm itself (the clear event is info, the alarm keeps its level). */
export const ALARM_SEVERITY: Record<AlarmKind, EventSeverity> = {
  utility_down: 'warning',
  battery_low: 'warning',
  battery_critical: 'critical',
};

export interface AlarmRecord {
  key: string;
  ts: number;
  alarm: AlarmKind;
  phase: AlarmPhase;
  severity: EventSeverity;
  /** Seconds between raise and clear of the same alarm; null when not paired in the list. */
  durationS: number | null;
  event: StoredEvent;
}

export function isAlarmEvent(type: EventType): boolean {
  return ALARM_EVENTS[type] !== undefined;
}

/**
 * Filters alarm events and pairs each clear with the open raise of the same alarm on the same boot.
 * Input order does not matter; output is newest first.
 */
export function alarmHistory(events: readonly StoredEvent[]): AlarmRecord[] {
  const asc = events
    .filter((e) => isAlarmEvent(e.type))
    .slice()
    .sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.seq - b.seq));

  const open = new Map<string, AlarmRecord>();
  const out: AlarmRecord[] = [];
  for (const e of asc) {
    const m = ALARM_EVENTS[e.type]!;
    const rec: AlarmRecord = {
      key: eventKey(e),
      ts: e.ts,
      alarm: m.alarm,
      phase: m.phase,
      severity: ALARM_SEVERITY[m.alarm],
      durationS: null,
      event: e,
    };
    // Counters and state restart on reboot, so pairs never cross boot_id.
    const slot = `${e.device_id}|${e.boot_id}|${m.alarm}`;
    if (m.phase === 'raised') {
      open.set(slot, rec);
    } else {
      const raise = open.get(slot);
      if (raise) {
        const d = Math.max(0, e.ts - raise.ts);
        raise.durationS = d;
        rec.durationS = d;
        open.delete(slot);
      }
    }
    out.push(rec);
  }
  return out.reverse();
}

/** Duration to a short label like "2 j 5 mnt" or "45 dtk". */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '-';
  const s = Math.round(seconds);
  if (s < 60) return `${s} dtk`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} mnt ${s % 60} dtk`;
  const h = Math.floor(m / 60);
  return `${h} j ${m % 60} mnt`;
}
