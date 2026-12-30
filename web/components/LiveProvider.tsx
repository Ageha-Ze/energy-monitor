'use client';
// One live MQTT connection for the whole app. Lives in the root layout so it survives page changes.
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { activeAlarms, type ActiveAlarm } from '@/lib/alarms';
import { publicConfig, type PublicConfig } from '@/lib/config';
import type { Reading, StoredEvent } from '@/lib/contract';
import { classifyLink, detectFrozen, type LinkInfo, type LiveState } from '@/lib/live';
import { useLiveFeed } from '@/hooks/useLiveFeed';
import { useNow } from '@/hooks/useNow';

export interface LiveContextValue {
  cfg: PublicConfig;
  live: LiveState;
  nowMs: number | null;
  link: LinkInfo;
  /** Newest live reading, or null before the first message. */
  current: Reading | null;
  /** True when the gateway is frozen (all values identical for 2 minutes or more). */
  frozen: boolean;
  /** True when the shown values are not fresh (offline, broker down, frozen). */
  stale: boolean;
  /** Per room (index 0..2): hot state, raised by a running fan or 36 C, cleared below 35 C with the fan off. */
  hot: boolean[];
  alarms: ActiveAlarm[];
  /** Events of the last 24 hours (stored and live), newest first. */
  events: StoredEvent[];
}

const LiveContext = createContext<LiveContextValue | null>(null);

export function LiveProvider({ children }: { children: ReactNode }) {
  const cfg = publicConfig;
  const live = useLiveFeed(cfg);
  const nowMs = useNow(1000);

  const frozen = useMemo(() => detectFrozen(live.readings), [live.readings]);
  const link = classifyLink({ broker: live.broker, latestAdvancedAtMs: live.latestAdvancedAtMs, nowMs: nowMs ?? 0, frozen });
  const hot = useMemo(() => live.eventState?.hot ?? [false, false, false], [live.eventState]);
  const alarms = useMemo(() => activeAlarms(live.latest, link, live.eventState), [live.latest, link, live.eventState]);

  const value: LiveContextValue = {
    cfg,
    live,
    nowMs,
    link,
    current: live.latest,
    frozen,
    stale: link.state !== 'online',
    hot,
    alarms,
    events: live.events,
  };

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveContextValue {
  const v = useContext(LiveContext);
  if (v === null) throw new Error('useLive dipakai di luar LiveProvider');
  return v;
}
