// Browser tab title: the worst active alarm first, otherwise the page title.
import type { ActiveAlarm } from './alarms';

export const APP_TITLE = 'Panel Datacenter';
export const ALARM_TITLE_SUFFIX = 'Panel Datacenter';

const RANK: Record<ActiveAlarm['key'], number> = {
  offline: 9,
  pln_down: 8,
  mcb_trip: 7,
  fan_blocked: 6,
  room_hot: 5,
  sensor_fault: 4,
  pzem_alarm: 3,
  frozen: 2,
  broker_down: 1,
};

/** Critical before warning; within the same severity the fixed rank above decides. */
export function worstAlarm(alarms: readonly ActiveAlarm[]): ActiveAlarm | null {
  let best: ActiveAlarm | null = null;
  for (const a of alarms) {
    if (best === null) {
      best = a;
      continue;
    }
    const sa = a.severity === 'critical' ? 1 : 0;
    const sb = best.severity === 'critical' ? 1 : 0;
    if (sa > sb || (sa === sb && RANK[a.key] > RANK[best.key])) best = a;
  }
  return best;
}

/** Same format as the metadata template in app/layout.tsx when there is no alarm. */
export function documentTitle(pageLabel: string, alarms: readonly ActiveAlarm[]): string {
  const worst = worstAlarm(alarms);
  if (worst !== null) return `${worst.title} | ${ALARM_TITLE_SUFFIX}`;
  return `${pageLabel} | ${APP_TITLE}`;
}
