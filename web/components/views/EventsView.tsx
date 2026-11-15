'use client';
import { EventLog } from '../EventLog';
import { useLive } from '../LiveProvider';
import { Panel } from '../ui';

export function EventsView() {
  const { events, eventsError } = useLive();
  return (
    <Panel
      title="Log kejadian"
      id="events"
      right={eventsError ? <span className="text-xs text-crit">{eventsError}</span> : <span className="text-xs text-muted">100 kejadian tersimpan terakhir ditambah kejadian live</span>}
    >
      <EventLog events={events} />
    </Panel>
  );
}
