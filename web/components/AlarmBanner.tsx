import type { ActiveAlarm } from '@/lib/live';

/** Alarm strip shown on every page while an alarm flag is set in the newest telemetry. */
export function AlarmBanner({ alarms, stale }: { alarms: ActiveAlarm[]; stale: boolean }) {
  if (alarms.length === 0) return null;
  return (
    <div role="alert" className="flex flex-col gap-1.5">
      {alarms.map((a) => {
        const critical = a.severity === 'critical';
        return (
          // Keyed by alarm, so the attention pulse runs once when this alarm appears and not on every update.
          <div key={a.key} className={`alarm-attn flex flex-wrap items-stretch border bg-panel ${critical ? 'alarm-crit border-crit' : 'alarm-warn border-warn'}`}>
            <div className={`flex items-center gap-2 px-3 py-2 text-white ${critical ? 'bg-cell-crit' : 'bg-cell-warn'}`}>
              <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true" fill="currentColor">
                <path d="M12 2 1 21h22L12 2zm0 6 .9 7h-1.8L12 8zm0 9.2a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z" />
              </svg>
              <span className="text-sm font-bold uppercase tracking-wider sm:text-base">{a.title}</span>
            </div>
            <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
              <span className="text-sm sm:text-base">{a.message}</span>
              {stale ? <span className="ml-auto text-xs text-muted">Berdasarkan data terakhir, data sedang basi</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
