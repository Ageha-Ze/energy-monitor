// Browser tab title: the worst active alarm first, otherwise the page title.
import type { ActiveAlarm } from './live';

export const APP_TITLE = 'Monitor Daya DC 12 V';
/** Shorter suffix while an alarm is shown so the alarm name stays readable in a narrow tab. */
export const ALARM_TITLE_SUFFIX = 'Monitor Daya DC';

const RANK: Record<ActiveAlarm['key'], number> = {
  battery_critical: 3,
  battery_low: 2,
  utility_down: 1,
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
  if (worst !== null) return `${worst.title} · ${ALARM_TITLE_SUFFIX}`;
  return `${pageLabel} | ${APP_TITLE}`;
}
