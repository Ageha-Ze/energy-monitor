'use client';
import { PueCard } from '../PueCard';
import { SingleLineDiagram } from '../SingleLineDiagram';
import { useLive } from '../LiveProvider';
import { EmptyState } from '../ui';

export function PanelView() {
  const { current, stale, frozen, link, hot, alarms } = useLive();
  return (
    <div className="flex flex-col gap-3 lg:min-h-0 lg:flex-1 lg:gap-2">
      {current === null ? <EmptyState>{link.state === 'broker-down' ? link.detail : 'Menunggu data'}</EmptyState> : null}
      <PueCard r={stale && !frozen ? null : current} />
      <SingleLineDiagram r={current} stale={stale} frozen={frozen} hot={hot} plnDown={alarms.some((a) => a.key === 'pln_down')} />
    </div>
  );
}
