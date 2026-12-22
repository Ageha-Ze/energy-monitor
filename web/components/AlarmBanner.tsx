import type { ActiveAlarm } from '@/lib/alarms';
import { worstAlarm } from '@/lib/title';
import { WarnGlyph } from './icons';

/** Alarm strip shown on every page while an alarm is active. */
export function AlarmBanner({ alarms, compact = false }: { alarms: ActiveAlarm[]; compact?: boolean }) {
  if (alarms.length === 0) return null;
  const worst = worstAlarm(alarms);
  if (compact && worst) {
    const critical = worst.severity === 'critical';
    const more = alarms.length - 1;
    return (
      <div role="alert" className={`alarm-attn flex shrink-0 items-stretch overflow-hidden r-banner border bg-panel ${critical ? 'alarm-crit border-crit' : 'alarm-warn border-warn'}`}>
        <div className={`flex items-center gap-2 px-3 py-1 text-white ${critical ? 'bg-cell-crit' : 'bg-cell-warn'}`}>
          <WarnGlyph className="h-5 w-5 shrink-0" />
          <span className="text-sm font-bold uppercase tracking-wider">{worst.title}</span>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-3 px-3 py-1">
          <span className="truncate text-sm">{worst.message}</span>
          {more > 0 ? <span className="ml-auto shrink-0 text-sm font-bold">+{more} alarm lain</span> : null}
        </div>
      </div>
    );
  }
  return (
    <div role="alert" className="flex flex-col gap-1.5">
      {alarms.map((a) => {
        const critical = a.severity === 'critical';
        return (
          // Keyed by alarm, so the attention pulse runs once when this alarm appears and not on every update.
          <div key={a.key} className={`alarm-attn flex flex-wrap items-stretch overflow-hidden r-banner border bg-panel ${critical ? 'alarm-crit border-crit' : 'alarm-warn border-warn'}`}>
            <div className={`flex items-center gap-2 px-3 py-2 text-white ${critical ? 'bg-cell-crit' : 'bg-cell-warn'}`}>
              <WarnGlyph className="h-5 w-5 shrink-0" />
              <span className="text-sm font-bold uppercase tracking-wider sm:text-lg">{a.title}</span>
            </div>
            <div className="flex flex-1 items-center px-3 py-2">
              <span className="text-sm sm:text-lg">{a.message}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
