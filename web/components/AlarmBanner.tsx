import type { ActiveAlarm } from '@/lib/live';

export function AlarmBanner({ alarms, stale }: { alarms: ActiveAlarm[]; stale: boolean }) {
  if (alarms.length === 0) return null;
  return (
    <div role="alert" className="flex flex-col gap-2">
      {alarms.map((a) => {
        const critical = a.severity === 'critical';
        return (
          <div
            key={a.key}
            className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border-2 px-4 py-3 ${
              critical ? 'border-crit bg-crit/12 text-crit' : 'border-warn bg-warn/12 text-warn'
            }`}
          >
            <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" aria-hidden="true" fill="currentColor">
              <path d="M12 2 1 21h22L12 2zm0 6 .9 7h-1.8L12 8zm0 9.2a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z" />
            </svg>
            <div className="text-lg font-bold uppercase tracking-wider">{a.title}</div>
            <div className="text-base text-ink">{a.message}</div>
            {stale ? <div className="ml-auto text-sm text-muted">Berdasarkan data terakhir, data sedang basi</div> : null}
          </div>
        );
      })}
    </div>
  );
}
