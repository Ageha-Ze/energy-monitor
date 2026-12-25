'use client';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { loadCards, TREND_CARDS_KEY, TREND_CARDS_KEY_V2, type TrendCardConfig } from '@/lib/trend-cards';

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
const readRaw = (key: string) => (): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const readCurrent = readRaw(TREND_CARDS_KEY);
const readV2 = readRaw(TREND_CARDS_KEY_V2);
const writeRaw = (value: string | null) => {
  try {
    localStorage.removeItem(TREND_CARDS_KEY_V2);
    if (value === null) localStorage.removeItem(TREND_CARDS_KEY);
    else localStorage.setItem(TREND_CARDS_KEY, value);
  } catch {
    /* storage blocked: change is lost on reload */
  }
  listeners.forEach((l) => l());
};

/** Trend card layout, kept in localStorage only (the dashboard never writes to the server). */
export function useTrendCards() {
  // Server snapshot is null so the first HTML matches the default layout.
  const raw = useSyncExternalStore(subscribe, readCurrent, () => null);
  const rawV2 = useSyncExternalStore(subscribe, readV2, () => null);
  const cards = useMemo<TrendCardConfig[]>(() => loadCards(raw, rawV2), [raw, rawV2]);
  const update = useCallback((next: TrendCardConfig[]) => writeRaw(JSON.stringify(next)), []);
  const reset = useCallback(() => writeRaw(null), []);
  return { cards, update, reset };
}
