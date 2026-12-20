'use client';
import { PanelCabinet } from '../PanelCabinet';
import { PzemCard } from '../PzemCard';
import { SingleLineDiagram } from '../SingleLineDiagram';
import { useLive } from '../LiveProvider';
import { EmptyState } from '../ui';

export function PanelView() {
  const { current, live, hot, stale, frozen, link } = useLive();
  return (
    <div className="flex flex-col gap-3">
      {current === null ? <EmptyState>{link.state === 'broker-down' ? link.detail : 'Menunggu pesan pertama dari gateway.'}</EmptyState> : null}
      <PanelCabinet r={current} hot={hot} stale={stale} frozen={frozen} />
      <PzemCard current={current} buffer={live.readings} stale={stale} />
      <SingleLineDiagram r={current} stale={stale} frozen={frozen} />
    </div>
  );
}
