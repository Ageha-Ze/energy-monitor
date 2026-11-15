'use client';
// Polls one of our own route handlers. Keeps the last good data while refreshing or on error.
// Retryable failures are retried with backoff even when periodic refresh is off.
import { useEffect, useState } from 'react';
import { isApiEnvelope, nextAttemptMs, remoteErrorMessage, type DataSource } from '@/lib/api';

export interface RemoteState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  source: DataSource | null;
  /** Key the current data belongs to; lets callers detect data for an old request. */
  dataKey: string | null;
}

export function useRemote<T>(url: string | null, refreshMs: number): RemoteState<T> {
  const [state, setState] = useState<RemoteState<T>>({
    data: null,
    error: null,
    loading: false,
    source: null,
    dataKey: null,
  });

  useEffect(() => {
    if (url === null) return;
    let ctrl: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let failures = 0;

    const load = async () => {
      ctrl?.abort();
      ctrl = new AbortController();
      setState((s) => ({ ...s, loading: true }));
      let delay: number | null = refreshMs > 0 ? refreshMs : null;
      try {
        const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
        const body: unknown = await res.json();
        if (!isApiEnvelope(body)) throw new Error('format');
        const source = (body as { source?: DataSource }).source ?? null;
        if (body.ok) {
          failures = 0;
          setState({ data: body.data as T, error: null, loading: false, source, dataKey: url });
        } else {
          const { code, retryable } = body.error;
          delay = nextAttemptMs(retryable === true, failures++, refreshMs);
          setState((s) => ({ ...s, error: remoteErrorMessage(code, delay), loading: false, source }));
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        delay = nextAttemptMs(true, failures++, refreshMs);
        setState((s) => ({ ...s, error: remoteErrorMessage('NETWORK', delay), loading: false }));
      }
      if (!stopped && delay !== null) timer = setTimeout(load, delay);
    };
    load();

    return () => {
      stopped = true;
      ctrl?.abort();
      if (timer) clearTimeout(timer);
    };
  }, [url, refreshMs]);

  return state;
}
