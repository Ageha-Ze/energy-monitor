'use client';
// Live data: mqtt.js over WebSocket (subscribe only, never publish), or the demo generator.
// Every message goes through the same reducer, which normalizes it with the contract core.
import { useEffect, useReducer } from 'react';
import type { PublicConfig } from '@/lib/config';
import { DEMO_STEP_S, demoPayloadAt } from '@/lib/demo';
import { initialLiveState, liveReducer, type LiveState } from '@/lib/live';

const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
const DEMO_BACKFILL_S = 300;

type Dispatch = (a: Parameters<typeof liveReducer>[1]) => void;

function runDemo(dispatch: Dispatch): () => void {
  dispatch({ type: 'broker', state: 'connected' });
  const nowS = Math.floor(Date.now() / 1000);
  let lastTs = Math.floor(nowS / DEMO_STEP_S) * DEMO_STEP_S;
  // Backfill so sparklines and events have content right away.
  for (let ts = lastTs - DEMO_BACKFILL_S; ts <= lastTs; ts += DEMO_STEP_S) {
    dispatch({ type: 'message', raw: JSON.stringify(demoPayloadAt(ts)), nowMs: Date.now(), silent: true });
  }
  let n = 0;
  const id = setInterval(() => {
    const ts = Math.floor(Date.now() / 1000 / DEMO_STEP_S) * DEMO_STEP_S;
    if (ts <= lastTs) return;
    lastTs = ts;
    n++;
    const raw = JSON.stringify(demoPayloadAt(ts));
    dispatch({ type: 'message', raw, nowMs: Date.now() });
    // The real gateway sometimes sends the same message twice.
    if (n % 7 === 0) dispatch({ type: 'message', raw, nowMs: Date.now() });
  }, 500);
  return () => clearInterval(id);
}

export function useLiveFeed(config: PublicConfig): LiveState {
  const [state, dispatch] = useReducer(liveReducer, undefined, initialLiveState);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;

    (async () => {
      if (config.demo) {
        cleanup = runDemo(dispatch);
        return;
      }
      const { default: mqtt } = await import('mqtt');
      if (cancelled) return;

      dispatch({ type: 'broker', state: 'connecting' });
      const client = mqtt.connect(config.mqttUrl, {
        clientId: `dcpanel-web-${Math.random().toString(16).slice(2, 10)}`,
        clean: true,
        keepalive: 30,
        protocolVersion: 4,
        connectTimeout: 10_000,
        reconnectPeriod: RECONNECT_MIN_MS,
        resubscribe: true,
      });
      const decoder = new TextDecoder();

      client.on('connect', () => {
        client.options.reconnectPeriod = RECONNECT_MIN_MS;
        dispatch({ type: 'broker', state: 'connected' });
        client.subscribe(config.topic, { qos: 0 }, (err) => {
          if (err) dispatch({ type: 'broker', state: 'error' });
        });
      });
      client.on('reconnect', () => {
        const prev = client.options.reconnectPeriod ?? RECONNECT_MIN_MS;
        client.options.reconnectPeriod = Math.min(RECONNECT_MAX_MS, prev * 2);
        dispatch({ type: 'broker', state: 'reconnecting' });
      });
      client.on('offline', () => dispatch({ type: 'broker', state: 'offline' }));
      client.on('close', () => dispatch({ type: 'broker', state: 'offline' }));
      client.on('error', () => dispatch({ type: 'broker', state: 'error' }));
      client.on('message', (_topic, payload) => {
        // Oversized payloads are cut before decoding; the contract rejects them anyway.
        const bytes = payload.length > 8192 ? payload.subarray(0, 8192) : payload;
        dispatch({ type: 'message', raw: decoder.decode(bytes), nowMs: Date.now() });
      });

      cleanup = () => {
        client.removeAllListeners();
        client.end(true);
      };
    })().catch(() => {
      if (!cancelled) dispatch({ type: 'broker', state: 'error' });
    });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [config.demo, config.mqttUrl, config.topic]);

  return state;
}
