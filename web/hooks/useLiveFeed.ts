'use client';
// Live data: mqtt.js over WebSocket (subscribe only, never publish), or the demo generator.
import { useEffect, useReducer } from 'react';
import type { PublicConfig } from '@/lib/config';
import { kindFromTopic, topicsFor } from '@/lib/contract';
import { DEMO_CYCLE_S, demoCycleEvents, demoStatus, demoTelemetryAt } from '@/lib/demo';
import { initialLiveState, liveReducer, type LiveAction, type LiveState } from '@/lib/live';

const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;

type Validator = Awaited<ReturnType<typeof loadValidator>>;

async function loadValidator() {
  const { createValidator } = await import('energy-monitor-contract');
  return createValidator();
}

/**
 * Validates one raw payload against the contract and turns it into a reducer action.
 * The contract ts window is not applied here: late samples from the device buffer are still
 * useful for the chart. Only samples far in the future are dropped, in liveReducer.
 */
function toAction(validator: Validator, kind: 'telemetry' | 'event' | 'status', raw: string | Uint8Array): LiveAction {
  const nowMs = Date.now();
  if (kind === 'telemetry') {
    const r = validator.validateRaw('telemetry', raw, { checkTs: false });
    return r.ok ? { type: 'telemetry', msg: r.value, nowMs } : { type: 'rejected' };
  }
  if (kind === 'event') {
    const r = validator.validateRaw('event', raw, { checkTs: false });
    return r.ok ? { type: 'event', msg: r.value, nowMs } : { type: 'rejected' };
  }
  const r = validator.validateRaw('status', raw, { checkTs: false });
  return r.ok ? { type: 'status', msg: r.value, nowMs } : { type: 'rejected' };
}

function runDemo(dispatch: (a: LiveAction) => void, validator: Validator): () => void {
  dispatch({ type: 'broker', state: 'connected' });
  dispatch(toAction(validator, 'status', JSON.stringify(demoStatus())));
  let lastTs = Math.floor(Date.now() / 2000) * 2 - 2;

  const tick = () => {
    const ts = Math.floor(Date.now() / 2000) * 2;
    if (ts <= lastTs) return;
    // Events between the previous and current tick, in order.
    const firstCycle = Math.floor((lastTs + 1) / DEMO_CYCLE_S);
    const lastCycle = Math.floor(ts / DEMO_CYCLE_S);
    for (let c = firstCycle; c <= lastCycle; c++) {
      for (const e of demoCycleEvents(c)) {
        if (e.ts > lastTs && e.ts <= ts) dispatch(toAction(validator, 'event', JSON.stringify(e)));
      }
    }
    dispatch(toAction(validator, 'telemetry', JSON.stringify(demoTelemetryAt(ts))));
    lastTs = ts;
  };
  tick();
  const id = setInterval(tick, 500);
  return () => clearInterval(id);
}

export function useLiveFeed(config: PublicConfig): LiveState {
  const [state, dispatch] = useReducer(liveReducer, config.deviceId, initialLiveState);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;

    (async () => {
      const validator = await loadValidator();
      if (cancelled) return;

      if (config.demo || config.topicPrefix === null) {
        cleanup = runDemo(dispatch, validator);
        return;
      }

      const prefix = config.topicPrefix;
      const topics = topicsFor(prefix);
      const { default: mqtt } = await import('mqtt');
      if (cancelled) return;

      dispatch({ type: 'broker', state: 'connecting' });
      const client = mqtt.connect(config.mqttUrl, {
        clientId: `emon-web-${Math.random().toString(16).slice(2, 10)}`,
        clean: true,
        keepalive: 30,
        protocolVersion: 4,
        connectTimeout: 10_000,
        reconnectPeriod: RECONNECT_MIN_MS,
        resubscribe: true,
      });

      client.on('connect', () => {
        client.options.reconnectPeriod = RECONNECT_MIN_MS;
        dispatch({ type: 'broker', state: 'connected' });
        client.subscribe(
          { [topics.telemetry]: { qos: 0 }, [topics.event]: { qos: 1 }, [topics.status]: { qos: 1 } },
          (err) => {
            if (err) dispatch({ type: 'broker', state: 'error' });
          },
        );
      });
      client.on('reconnect', () => {
        // Exponential backoff between attempts, capped.
        const prev = client.options.reconnectPeriod ?? RECONNECT_MIN_MS;
        client.options.reconnectPeriod = Math.min(RECONNECT_MAX_MS, prev * 2);
        dispatch({ type: 'broker', state: 'reconnecting' });
      });
      client.on('offline', () => dispatch({ type: 'broker', state: 'offline' }));
      client.on('close', () => dispatch({ type: 'broker', state: 'offline' }));
      client.on('error', () => dispatch({ type: 'broker', state: 'error' }));
      client.on('message', (topic, payload) => {
        const kind = kindFromTopic(prefix, topic);
        if (kind === null) return;
        dispatch(toAction(validator, kind, payload));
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
  }, [config.demo, config.topicPrefix, config.mqttUrl]);

  return state;
}
