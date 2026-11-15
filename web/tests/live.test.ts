import { describe, expect, it } from 'vitest';
import normal from 'energy-monitor-contract/fixtures/valid/telemetry.utility-normal.json';
import discharging from 'energy-monitor-contract/fixtures/valid/telemetry.battery-discharging.json';
import critical from 'energy-monitor-contract/fixtures/valid/telemetry.alarms-active.json';
import atsTransfer from 'energy-monitor-contract/fixtures/valid/event.ats-transfer.json';
import utilityDown from 'energy-monitor-contract/fixtures/valid/event.utility-down.json';
import online from 'energy-monitor-contract/fixtures/valid/status.online.json';
import offline from 'energy-monitor-contract/fixtures/valid/status.offline.json';
import type { DeviceEvent, Status, Telemetry } from '@/lib/contract';
import {
  activeAlarms,
  batteryFlow,
  classifyLink,
  initialLiveState,
  insertTelemetry,
  liveReducer,
  mergeEvents,
  toStoredEvent,
  type LiveState,
} from '@/lib/live';

const base = normal as Telemetry;
const at = (ts: number, seq: number, over: Partial<Telemetry> = {}): Telemetry => ({ ...base, ts, seq, ...over });

describe('insertTelemetry', () => {
  it('appends in order', () => {
    let buf: Telemetry[] = [];
    for (let k = 0; k < 3; k++) buf = insertTelemetry(buf, at(1794708000 + 2 * k, k)).buffer;
    expect(buf.map((t) => t.seq)).toEqual([0, 1, 2]);
  });
  it('inserts late samples at the right place and flags them', () => {
    const r = insertTelemetry([at(1794708000, 0), at(1794708004, 2)], at(1794708002, 1));
    expect(r.outOfOrder).toBe(true);
    expect(r.buffer.map((t) => t.seq)).toEqual([0, 1, 2]);
  });
  it('drops duplicates by boot_id and seq', () => {
    const r = insertTelemetry([at(1794708000, 0), at(1794708002, 1)], at(1794708002, 1));
    expect(r.duplicate).toBe(true);
    expect(r.buffer).toHaveLength(2);
  });
  it('keeps samples with same seq from a different boot', () => {
    const r = insertTelemetry([at(1794708000, 0)], at(1794708000, 0, { boot_id: 'aaaaaaaa' }));
    expect(r.duplicate).toBe(false);
    expect(r.buffer).toHaveLength(2);
  });
  it('trims by span and max length', () => {
    const buf = [at(1794700000, 0), at(1794708000, 1)];
    expect(insertTelemetry(buf, at(1794708002, 2), { spanS: 60 }).buffer.map((t) => t.seq)).toEqual([1, 2]);
    expect(insertTelemetry(buf, at(1794708002, 2), { max: 2 }).buffer.map((t) => t.seq)).toEqual([1, 2]);
  });
});

describe('liveReducer', () => {
  const s0 = initialLiveState();
  it('late sample does not replace latest', () => {
    let s = liveReducer(s0, { type: 'telemetry', msg: at(1794708010, 5), nowMs: 1000 });
    s = liveReducer(s, { type: 'telemetry', msg: at(1794708002, 1), nowMs: 2000 });
    expect(s.latest?.seq).toBe(5);
    expect(s.latestAdvancedAtMs).toBe(1000);
    expect(s.telemetry.map((t) => t.seq)).toEqual([1, 5]);
    expect(s.stats.outOfOrder).toBe(1);
  });
  it('follows only the first device seen (or the configured one)', () => {
    let s = liveReducer(s0, { type: 'telemetry', msg: at(1794708000, 0), nowMs: 0 });
    s = liveReducer(s, { type: 'telemetry', msg: at(1794708002, 1, { device_id: 'em-other-02' }), nowMs: 0 });
    expect(s.telemetry).toHaveLength(1);
    expect(s.stats.ignored).toBe(1);
    const cfg = liveReducer(initialLiveState('em-other-02'), { type: 'telemetry', msg: at(1794708000, 0), nowMs: 0 });
    expect(cfg.telemetry).toHaveLength(0);
  });
  it('ignores a stale LWT from an older boot', () => {
    let s = liveReducer(s0, { type: 'status', msg: { ...(online as Status), boot_id: 'bbbbbbbb' }, nowMs: 0 });
    s = liveReducer(s, { type: 'status', msg: offline as Status, nowMs: 1 });
    expect(s.status?.state).toBe('online');
    s = liveReducer(s, { type: 'status', msg: { ...(offline as Status), boot_id: 'bbbbbbbb' }, nowMs: 2 });
    expect(s.status?.state).toBe('offline');
  });
  it('dedups events and sorts newest first', () => {
    let s: LiveState = s0;
    s = liveReducer(s, { type: 'event', msg: utilityDown as DeviceEvent, nowMs: 0 });
    s = liveReducer(s, { type: 'event', msg: atsTransfer as DeviceEvent, nowMs: 0 });
    s = liveReducer(s, { type: 'event', msg: atsTransfer as DeviceEvent, nowMs: 0 });
    expect(s.events.map((e) => e.type)).toEqual(['ats_transfer', 'utility_down']);
    expect(s.events[1].severity).toBe('warning');
  });
});

describe('mergeEvents', () => {
  it('merges live and stored lists with ts and seq ordering', () => {
    const a = toStoredEvent(utilityDown as DeviceEvent, 1);
    const b = toStoredEvent(atsTransfer as DeviceEvent, 1);
    const sameTs = toStoredEvent({ ...(atsTransfer as DeviceEvent), seq: 9 }, 1);
    expect(mergeEvents([a], [b, a], [sameTs]).map((e) => e.seq)).toEqual([9, 4, 3]);
  });
});

describe('classifyLink', () => {
  const input = {
    broker: 'connected' as const,
    status: online as Status,
    statusReceivedAtMs: 0,
    latest: at(1794708000, 1),
    latestAdvancedAtMs: 100_000,
    nowMs: 105_000,
  };
  it('online when data is fresh', () => {
    expect(classifyLink(input).state).toBe('online');
  });
  it('stale after 10 seconds without new data', () => {
    expect(classifyLink({ ...input, nowMs: 110_000 }).state).toBe('online');
    expect(classifyLink({ ...input, nowMs: 110_001 }).state).toBe('stale');
  });
  it('offline on LWT unless newer data arrived after it', () => {
    expect(classifyLink({ ...input, status: offline as Status, statusReceivedAtMs: 101_000 }).state).toBe('offline');
    expect(classifyLink({ ...input, status: offline as Status, statusReceivedAtMs: 99_000 }).state).toBe('online');
    expect(
      classifyLink({ ...input, status: { ...(offline as Status), boot_id: 'cccccccc' }, statusReceivedAtMs: 101_000 }).state,
    ).toBe('online');
  });
  it('waiting with no data, broker-down when not connected', () => {
    expect(classifyLink({ ...input, latest: null, latestAdvancedAtMs: null }).state).toBe('waiting');
    expect(classifyLink({ ...input, broker: 'reconnecting' }).state).toBe('broker-down');
  });
});

describe('batteryFlow and alarms', () => {
  it('classifies signed battery current', () => {
    expect(batteryFlow(0.214)).toBe('charging');
    expect(batteryFlow(-1.96)).toBe('discharging');
    expect(batteryFlow(0.01)).toBe('idle');
  });
  it('lists active alarms most severe first', () => {
    expect(activeAlarms(base)).toEqual([]);
    expect(activeAlarms(discharging as Telemetry).map((a) => a.key)).toEqual(['utility_down']);
    expect(activeAlarms(critical as Telemetry).map((a) => a.key)).toEqual(['battery_critical', 'battery_low', 'utility_down']);
    expect(activeAlarms(null)).toEqual([]);
  });
});
