// Active alarms (from the newest reading and link state) and alarm history (from live events).
import { HOT_ON_C, isSensorBad, type EventSeverity, type EventState, type EventType, type Reading, type StoredEvent } from './contract';
import { formatNumber } from './format';
import type { LinkInfo } from './live';
import { eventKey } from './live';
import { LIVE_MIN_V } from './single-line';

export type AlarmKey = 'pln_down' | 'mcb_trip' | 'fan_blocked' | 'room_hot' | 'sensor_fault' | 'pzem_alarm' | 'frozen' | 'offline' | 'broker_down';

export interface ActiveAlarm {
  key: AlarmKey;
  severity: EventSeverity;
  title: string;
  message: string;
  /** Rooms involved (1..3), empty for panel-level alarms. */
  rooms: number[];
}

/** Rooms currently hot: hysteresis state when known, else fan running or temperature at or above HOT_ON_C. */
export function hotRooms(r: Reading | null, hot?: readonly boolean[] | null): boolean[] {
  if (r === null) return [false, false, false];
  const temps = [r.t1, r.t2, r.t3];
  const fans = [r.fan1, r.fan2, r.fan3];
  return temps.map((t, i) => (hot ? hot[i] === true : fans[i] === 1 || (t !== null && t >= HOT_ON_C)));
}

/** Rooms whose fan is commanded on while the MCB is tripped. */
export function blockedFans(r: Reading | null): number[] {
  if (r === null || r.mcb !== 0) return [];
  return [r.k1, r.k2, r.k3].flatMap((k, i) => (k === 1 ? [i + 1] : []));
}

const list = (rooms: readonly number[]) => rooms.map((n) => `Rack 0${n}`).join(', ');

/**
 * Alarms most severe first. `state` is the event state of the live feed: with it, the PLN alarm waits for
 * PLN_DOWN_READINGS readings in a row and the sensor alarm for two, so a loose meter wire or the all-zero first
 * message of a restarting gateway raises nothing.
 */
export function activeAlarms(r: Reading | null, link: Pick<LinkInfo, 'state'>, state?: EventState | null): ActiveAlarm[] {
  const hot = state?.hot;
  const out: ActiveAlarm[] = [];
  if (link.state === 'offline') {
    out.push({ key: 'offline', severity: 'critical', title: 'Gateway offline', message: 'Tidak ada data dari gateway. Data terakhir ditampilkan.', rooms: [] });
  }
  if (link.state === 'broker-down') {
    out.push({ key: 'broker_down', severity: 'warning', title: 'Broker terputus', message: 'Broker MQTT tidak terhubung.', rooms: [] });
  }
  if (link.state === 'frozen') {
    out.push({ key: 'frozen', severity: 'warning', title: 'Sensor tidak update', message: 'Angka sama 2 menit. Periksa gateway.', rooms: [] });
  }
  if (r !== null) {
    // PLN meter in Panel LVMDP. A missing value is not an outage.
    if (r.pm_v !== null && r.pm_v < LIVE_MIN_V && (!state || state.pln_down === true)) {
      const onUps = r.v !== null && r.v >= LIVE_MIN_V;
      out.push({ key: 'pln_down', severity: 'critical', title: 'PLN padam', message: `Panel LVMDP ${formatNumber(r.pm_v, 1)} V. ${onUps ? 'Beban memakai UPS.' : 'Output UPS juga mati.'}`, rooms: [] });
    }
    if (r.mcb === 0) {
      out.push({ key: 'mcb_trip', severity: 'critical', title: 'CB01 terputus', message: 'Kipas tidak dapat daya.', rooms: [] });
    }
    const blocked = blockedFans(r);
    if (blocked.length > 0) {
      out.push({ key: 'fan_blocked', severity: 'critical', title: 'Kipas terhalang', message: `CB01 terputus: ${list(blocked)}.`, rooms: blocked });
    }
    const rooms = hotRooms(r, hot).flatMap((h, i) => (h ? [i + 1] : []));
    if (rooms.length > 0) {
      const temps = [r.t1, r.t2, r.t3];
      const fans = [r.fan1, r.fan2, r.fan3];
      const detail = rooms.map((n) => `Rack 0${n} ${formatNumber(temps[n - 1], 1)} °C${fans[n - 1] === 1 ? ', kipas menyala' : ''}`).join('; ');
      out.push({ key: 'room_hot', severity: 'warning', title: 'Rack panas', message: detail, rooms });
    }
    const faulty = [r.t1, r.t2, r.t3].flatMap((t, i) => ((state ? state.fault?.[i] === true : isSensorBad(t)) ? [i + 1] : []));
    if (faulty.length > 0) {
      out.push({ key: 'sensor_fault', severity: 'warning', title: 'Sensor bermasalah', message: `Suhu tidak terbaca: ${list(faulty)}.`, rooms: faulty });
    }
    if (r.pzem_alarm === 1) {
      out.push({ key: 'pzem_alarm', severity: 'warning', title: 'Alarm PZEM', message: 'Alarm dari power meter.', rooms: [] });
    }
  }
  const rank = (s: EventSeverity) => (s === 'critical' ? 2 : s === 'warning' ? 1 : 0);
  return out.sort((a, b) => rank(b.severity) - rank(a.severity));
}

// ---------- history ----------

export type AlarmKind = 'pln_down' | 'mcb_trip' | 'fan_blocked' | 'room_hot' | 'sensor_fault' | 'pzem_alarm';
export type AlarmPhase = 'raised' | 'cleared';

const ALARM_EVENTS: Partial<Record<EventType, { alarm: AlarmKind; phase: AlarmPhase }>> = {
  pln_down: { alarm: 'pln_down', phase: 'raised' },
  pln_restored: { alarm: 'pln_down', phase: 'cleared' },
  mcb_trip: { alarm: 'mcb_trip', phase: 'raised' },
  mcb_restored: { alarm: 'mcb_trip', phase: 'cleared' },
  fan_blocked: { alarm: 'fan_blocked', phase: 'raised' },
  fan_blocked_cleared: { alarm: 'fan_blocked', phase: 'cleared' },
  room_hot: { alarm: 'room_hot', phase: 'raised' },
  room_hot_cleared: { alarm: 'room_hot', phase: 'cleared' },
  sensor_fault: { alarm: 'sensor_fault', phase: 'raised' },
  sensor_restored: { alarm: 'sensor_fault', phase: 'cleared' },
  pzem_alarm: { alarm: 'pzem_alarm', phase: 'raised' },
  pzem_alarm_cleared: { alarm: 'pzem_alarm', phase: 'cleared' },
};

export const ALARM_TITLE: Record<AlarmKind, string> = {
  pln_down: 'PLN padam',
  mcb_trip: 'CB01 terputus',
  fan_blocked: 'Kipas terhalang',
  room_hot: 'Rack panas',
  sensor_fault: 'Sensor bermasalah',
  pzem_alarm: 'Alarm PZEM',
};

export const ALARM_SEVERITY: Record<AlarmKind, EventSeverity> = {
  pln_down: 'critical',
  mcb_trip: 'critical',
  fan_blocked: 'critical',
  room_hot: 'warning',
  sensor_fault: 'warning',
  pzem_alarm: 'warning',
};

export interface AlarmRecord {
  key: string;
  ts: number;
  alarm: AlarmKind;
  phase: AlarmPhase;
  severity: EventSeverity;
  room: number | null;
  /** Seconds between raise and clear of the same alarm; null when not paired. */
  durationS: number | null;
  event: StoredEvent;
}

export function isAlarmEvent(type: EventType): boolean {
  return ALARM_EVENTS[type] !== undefined;
}

/** Filters alarm events and pairs each clear with the open raise of the same alarm and room. Newest first. */
export function alarmHistory(events: readonly StoredEvent[]): AlarmRecord[] {
  // Stable ascending sort; within one ts keep the order of the input reversed (input is newest first).
  const asc = events.filter((e) => isAlarmEvent(e.type)).slice().reverse().sort((a, b) => a.ts - b.ts);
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
      room: e.room,
      durationS: null,
      event: e,
    };
    const slot = `${m.alarm}|${e.room ?? ''}`;
    if (m.phase === 'raised') {
      // The browser raises an alarm again when it opens during one that the server already logged: keep the first.
      if (open.has(slot)) continue;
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
