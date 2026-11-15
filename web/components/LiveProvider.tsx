'use client';
// One live MQTT connection for the whole app. Lives in the root layout so it survives page changes.
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { DataSource } from '@/lib/api';
import type { EventsResult, LatestResult, StoredEvent, Telemetry } from '@/lib/contract';
import { publicConfig, type PublicConfig } from '@/lib/config';
import {
  activeAlarms,
  classifyLink,
  mergeEvents,
  otherDevices,
  type ActiveAlarm,
  type LinkInfo,
  type LiveState,
} from '@/lib/live';
import { useLiveFeed } from '@/hooks/useLiveFeed';
import { useNow } from '@/hooks/useNow';
import { useRemote, type RemoteState } from '@/hooks/useRemote';

export interface LiveContextValue {
  cfg: PublicConfig;
  live: LiveState;
  nowMs: number | null;
  link: LinkInfo;
  /** Newest live sample, or the last stored reading before the first live sample. */
  current: Telemetry | null;
  fromStore: boolean;
  stale: boolean;
  alarms: ActiveAlarm[];
  others: string[];
  /** Live and stored events, newest first. */
  events: StoredEvent[];
  eventsError: string | null;
  storeSource: DataSource | null;
}

const LiveContext = createContext<LiveContextValue | null>(null);

/** Remote data is used only when its source matches the live mode; demo and real data never mix. */
export function sameMode<T>(r: RemoteState<T>, demo: boolean): T | null {
  return r.data !== null && (r.source === 'demo') === demo ? r.data : null;
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const cfg = publicConfig;
  const live = useLiveFeed(cfg);
  const nowMs = useNow(1000);
  const remoteEvents = useRemote<EventsResult>('/api/events?limit=100', 60_000);
  const remoteLatest = useRemote<LatestResult>('/api/latest', 0);

  const eventsData = sameMode(remoteEvents, cfg.demo);
  const latestData = sameMode(remoteLatest, cfg.demo);

  const events = useMemo(() => mergeEvents(live.events, eventsData?.events ?? []), [live.events, eventsData]);

  const link = classifyLink({
    broker: live.broker,
    status: live.status,
    statusReceivedAtMs: live.statusReceivedAtMs,
    latest: live.latest,
    latestAdvancedAtMs: live.latestAdvancedAtMs,
    nowMs: nowMs ?? 0,
  });

  const current = live.latest ?? latestData?.reading ?? null;

  const value: LiveContextValue = {
    cfg,
    live,
    nowMs,
    link,
    current,
    fromStore: live.latest === null && latestData?.reading != null,
    stale: link.state !== 'online',
    alarms: activeAlarms(current),
    others: otherDevices(live),
    events,
    eventsError: remoteEvents.error,
    storeSource: remoteLatest.source ?? remoteEvents.source,
  };

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveContextValue {
  const v = useContext(LiveContext);
  if (v === null) throw new Error('useLive dipakai di luar LiveProvider');
  return v;
}
