'use client';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { defaultCards, parseCards, TREND_CARDS_KEY, type TrendCardConfig } from '@/lib/trend-cards';

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
const readRaw = (): string | null => {
  try {
    return localStorage.getItem(TREND_CARDS_KEY);
  } catch {
    return null;
  }
};
const writeRaw = (value: string | null) => {
  try {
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
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const cards = useMemo<TrendCardConfig[]>(() => parseCards(raw) ?? defaultCards(), [raw]);
  const update = useCallback((next: TrendCardConfig[]) => writeRaw(JSON.stringify(next)), []);
  const reset = useCallback(() => writeRaw(null), []);
  return { cards, update, reset };
}
