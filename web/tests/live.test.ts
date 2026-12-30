import { describe, expect, it } from 'vitest';
import { formatWib, type GatewayTelemetry } from '@/lib/contract';
import { activeAlarms, alarmHistory, blockedFans, hotRooms } from '@/lib/alarms';
import { classifyLink, detectFrozen, initialLiveState, insertReading, intervalStats, liveReducer, openHotRooms, openPlnOutage, type LiveAction, type LiveState } from '@/lib/live';
import { demoReadingAt } from '@/lib/demo';

const T0 = 1_794_700_000;
const nowOf = (ts: number) => ts * 1000;

function payload(ts: number, over: Partial<{ t: number; k: number; mcb: number | boolean; alarm: number | null; p: number }> = {}): GatewayTelemetry {
  const t = over.t ?? 31;
  return {
    timestamp: formatWib(ts),
    pzem: { v: 219.9, i: 0.05, p: over.p ?? 3, e_wh: 74, e_kwh: 0.074, f: 50, pf: 0.3, alarm: (over.alarm ?? 0) as 0 },
    md02: { '1': { temperature: t, humidity: 50 }, '2': { temperature: t, humidity: 50 }, '3': { temperature: t, humidity: 50 } },
    control: { k1: (over.k ?? 0) as 0, k2: (over.k ?? 0) as 0, k3: (over.k ?? 0) as 0 },
    mcbClosedStatus: over.mcb ?? 1,
  } as GatewayTelemetry;
}

function feed(state: LiveState, ts: number, over?: Parameters<typeof payload>[1], nowMs = nowOf(ts)): LiveState {
  const action: LiveAction = { type: 'message', raw: JSON.stringify(payload(ts, over)), nowMs };
  return liveReducer(state, action);
}

describe('normalize + dedup + order pipeline', () => {
  it('accepts valid messages, sorts, and keeps the greatest ts as latest', () => {
    let s = initialLiveState();
    s = feed(s, T0 + 10);
    s = feed(s, T0 + 5, undefined, nowOf(T0 + 12)); // late
    s = feed(s, T0 + 15);
    expect(s.readings.map((r) => r.ts)).toEqual([T0 + 5, T0 + 10, T0 + 15]);
    expect(s.latest?.ts).toBe(T0 + 15);
    expect(s.stats.accepted).toBe(3);
    expect(s.stats.outOfOrder).toBe(1);
  });

  it('counts duplicates by ts_wib and does not add a reading', () => {
    let s = feed(initialLiveState(), T0);
    s = feed(s, T0, undefined, nowOf(T0) + 100);
    expect(s.readings).toHaveLength(1);
    expect(s.stats.duplicate).toBe(1);
    expect(s.stats.received).toBe(2);
    expect(s.stats.accepted).toBe(1);
  });

  it('ignores and counts invalid payloads with the reason', () => {
    let s = initialLiveState();
    s = liveReducer(s, { type: 'message', raw: '{not json', nowMs: nowOf(T0) });
    s = liveReducer(s, { type: 'message', raw: JSON.stringify({ timestamp: 'x' }), nowMs: nowOf(T0) });
    expect(s.readings).toHaveLength(0);
    expect(s.stats.invalid).toBe(2);
    expect(s.stats.invalidByCode.INVALID_JSON).toBe(1);
    expect(s.stats.invalidByCode.SCHEMA_INVALID).toBe(1);
    expect(s.stats.lastInvalid?.code).toBe('SCHEMA_INVALID');
    expect(s.lastRaw?.text).toContain('timestamp');
  });

  it('drops timestamps more than 60 s in the future', () => {
    const s = liveReducer(initialLiveState(), { type: 'message', raw: JSON.stringify(payload(T0 + 120)), nowMs: nowOf(T0) });
    expect(s.latest).toBeNull();
    expect(s.stats.lastInvalid?.code).toBe('TS_IN_FUTURE');
    const ok = liveReducer(initialLiveState(), { type: 'message', raw: JSON.stringify(payload(T0 + 50)), nowMs: nowOf(T0) });
    expect(ok.latest).not.toBeNull();
  });

  it('accepts boolean and numeric mcbClosedStatus', () => {
    expect(feed(initialLiveState(), T0, { mcb: true }).latest?.mcb).toBe(1);
    expect(feed(initialLiveState(), T0, { mcb: 0 }).latest?.mcb).toBe(0);
  });

  it('trims the buffer by span', () => {
    let buf: ReturnType<typeof insertReading>['buffer'] = [];
    for (let k = 0; k < 500; k++) buf = insertReading(buf, demoReadingAt(T0 + k * 5), { spanS: 600 }).buffer;
    expect(buf[buf.length - 1].ts - buf[0].ts).toBeLessThanOrEqual(600);
  });
});

describe('live events with hysteresis', () => {
  it('emits one room_hot for 35.5 -> 36.2 -> 35.6 -> 36.1 and clears below 35', () => {
    let s = initialLiveState();
    const temps = [35.5, 36.2, 35.6, 36.1, 34.9];
    temps.forEach((t, k) => (s = feed(s, T0 + k * 5, { t })));
    const types = s.events.map((e) => e.type).filter((t) => t.startsWith('room_hot'));
    expect(types.filter((t) => t === 'room_hot')).toHaveLength(3); // rooms 1..3 once each
    expect(types.filter((t) => t === 'room_hot_cleared')).toHaveLength(3);
    expect(s.eventState?.hot).toEqual([false, false, false]);
  });

  it('reports mcb_trip and fan_blocked on transition', () => {
    let s = feed(initialLiveState(), T0, { k: 1, mcb: 1 });
    s = feed(s, T0 + 5, { k: 1, mcb: 0 });
    const types = s.events.map((e) => e.type);
    expect(types).toContain('mcb_trip');
    expect(types.filter((t) => t === 'fan_blocked')).toHaveLength(3);
  });

  it('late readings do not derive events', () => {
    let s = feed(initialLiveState(), T0 + 10, { mcb: 1 });
    s = feed(s, T0 + 5, { mcb: 0 });
    expect(s.events).toHaveLength(0);
  });
});

describe('link status', () => {
  const base = { broker: 'connected' as const, nowMs: 100_000 };
  it('is connecting, then waiting, then online', () => {
    expect(classifyLink({ ...base, broker: 'connecting', latestAdvancedAtMs: null }).state).toBe('broker-down');
    expect(classifyLink({ ...base, latestAdvancedAtMs: null }).state).toBe('waiting');
    const l = classifyLink({ ...base, latestAdvancedAtMs: 95_000 });
    expect(l.state).toBe('online');
    expect(l.ageS).toBe(5);
  });
  it('goes offline after STALE_AFTER_S', () => {
    expect(classifyLink({ ...base, latestAdvancedAtMs: 70_000 }).state).toBe('online');
    expect(classifyLink({ ...base, latestAdvancedAtMs: 69_000 }).state).toBe('offline');
  });
  it('shows frozen only while data is fresh', () => {
    expect(classifyLink({ ...base, latestAdvancedAtMs: 95_000, frozen: true }).state).toBe('frozen');
    expect(classifyLink({ ...base, latestAdvancedAtMs: 10_000, frozen: true }).state).toBe('offline');
  });
  it('broker down wins over data age', () => {
    expect(classifyLink({ ...base, broker: 'reconnecting', latestAdvancedAtMs: 99_000 }).state).toBe('broker-down');
  });
});

describe('frozen detection', () => {
  it('detects identical values over 120 s with moving timestamps', () => {
    const rs = Array.from({ length: 30 }, (_, k) => ({ ...demoReadingAt(T0), ts: T0 + k * 5, ts_wib: formatWib(T0 + k * 5) }));
    expect(detectFrozen(rs)).toBe(true);
    expect(detectFrozen(rs.slice(0, 20))).toBe(false); // span 95 s
  });
  it('is not frozen when any value changed inside the window', () => {
    const rs = Array.from({ length: 30 }, (_, k) => ({ ...demoReadingAt(T0), ts: T0 + k * 5, ts_wib: formatWib(T0 + k * 5), p: k === 12 ? 9 : 3 }));
    expect(detectFrozen(rs)).toBe(false);
  });
  it('recovers once values change again', () => {
    const rs = Array.from({ length: 30 }, (_, k) => ({ ...demoReadingAt(T0), ts: T0 + k * 5, ts_wib: formatWib(T0 + k * 5), p: k === 29 ? 9 : 3 }));
    expect(detectFrozen(rs)).toBe(false);
  });
});

describe('active alarms and effective fan', () => {
  const online = { state: 'online' as const };
  const read = (over: Parameters<typeof payload>[1]) => feed(initialLiveState(), T0, over).latest!;

  it('shows the fan off when the MCB tripped even though kN = 1', () => {
    const r = read({ k: 1, mcb: 0 });
    expect([r.k1, r.fan1]).toEqual([1, 0]);
    expect(blockedFans(r)).toEqual([1, 2, 3]);
    const keys = activeAlarms(r, online).map((a) => a.key);
    expect(keys).toEqual(expect.arrayContaining(['mcb_trip', 'fan_blocked']));
  });
  it('has no alarm in the normal state', () => {
    expect(activeAlarms(read({ k: 0, mcb: 1 }), online)).toEqual([]);
  });
  it('flags hot rooms by hysteresis state, falling back to 36 C', () => {
    const r = read({ t: 35.5 });
    expect(hotRooms(r, [true, false, false])).toEqual([true, false, false]);
    expect(hotRooms(read({ t: 36 }))).toEqual([true, true, true]);
    expect(activeAlarms(read({ t: 36.4 }), online, { hot: [true, true, true] }).map((a) => a.key)).toContain('room_hot');
  });
  it('raises the rack alarm while the fan runs, even below 36 C', () => {
    const r = read({ t: 34, k: 1, mcb: 1 });
    const hot = activeAlarms(r, online).find((a) => a.key === 'room_hot');
    expect(hot?.rooms).toEqual([1, 2, 3]);
    expect(hot?.message).toContain('Rack 01 34,0 °C, kipas menyala');
    expect(hotRooms(read({ t: 34, k: 1, mcb: 0 }))).toEqual([false, false, false]);
  });
  it('flags a PLN outage from the PLN meter only', () => {
    const r = { ...read({ k: 0, mcb: 1 }), v: 224 };
    const pln = (o: object) => activeAlarms({ ...r, ...o }, online).find((a) => a.key === 'pln_down');
    expect(pln({ pm_v: 0 })).toMatchObject({ severity: 'critical', message: 'Panel LVMDP 0,0 V. Beban memakai UPS.' });
    expect(pln({ pm_v: 0, v: 0 })?.message).toBe('Panel LVMDP 0,0 V. Output UPS juga mati.');
    expect(pln({ pm_v: 224 })).toBeUndefined();
    expect(pln({ pm_v: null })).toBeUndefined();
  });
  it('ignores one all-zero message (gateway restart), alarms on the second', () => {
    const zero = { ...read({ k: 0, mcb: 1, t: 0 }), pm_v: 0 };
    const keys = (s: Parameters<typeof activeAlarms>[2]) => activeAlarms(zero, online, s).map((a) => a.key);
    expect(keys({ hot: [false, false, false] })).toEqual([]);
    expect(keys({ hot: [false, false, false], pln_down: true, fault: [true, false, false] })).toEqual(['pln_down', 'sensor_fault']);
  });
  it('flags PZEM alarm, frozen, offline, broker down', () => {
    expect(activeAlarms(read({ alarm: 1 }), online).map((a) => a.key)).toContain('pzem_alarm');
    const r = read({});
    expect(activeAlarms(r, { state: 'frozen' }).map((a) => a.key)).toContain('frozen');
    expect(activeAlarms(r, { state: 'offline' })[0].key).toBe('offline');
    expect(activeAlarms(r, { state: 'broker-down' }).map((a) => a.key)).toContain('broker_down');
    expect(activeAlarms(null, { state: 'waiting' })).toEqual([]);
  });
  it('orders critical before warning', () => {
    const list = activeAlarms(read({ k: 1, mcb: 0, alarm: 1 }), online);
    expect(list[0].severity).toBe('critical');
    expect(list[list.length - 1].severity).toBe('warning');
  });
});

describe('alarm history', () => {
  it('pairs a PLN outage with its return', () => {
    const e = (ts: number, type: 'pln_down' | 'pln_restored') => ({ ts, ts_wib: String(ts), type, room: null, severity: 'info' as const, detail: 'x', received_at: ts });
    const h = alarmHistory([e(T0 + 60, 'pln_restored'), e(T0, 'pln_down')]);
    expect(h.map((r) => [r.alarm, r.phase, r.durationS])).toEqual([['pln_down', 'cleared', 60], ['pln_down', 'raised', 60]]);
  });
  it('pairs raise and clear per alarm and room with duration', () => {
    let s = feed(initialLiveState(), T0, { t: 30 });
    s = feed(s, T0 + 5, { t: 37 });
    s = feed(s, T0 + 65, { t: 34 });
    const h = alarmHistory(s.events).filter((r) => r.alarm === 'room_hot' && r.room === 1);
    expect(h.map((r) => r.phase)).toEqual(['cleared', 'raised']);
    expect(h[0].durationS).toBe(60);
    expect(h[1].durationS).toBe(60);
  });
});

describe('stored events at page load', () => {
  const ev = (ts: number, type: string, room = 1) => ({ ts, ts_wib: formatWib(ts), type, room, severity: 'warning', detail: '', received_at: ts }) as never;
  const rack1 = (s: LiveState) => [s.eventState?.hot[0], activeAlarms(s.latest, { state: 'online' }, s.eventState).find((a) => a.key === 'room_hot')?.rooms ?? []];
  const load = (s: LiveState, events: never[]) => liveReducer(s, { type: 'history', events });

  it('keeps an open rack alarm while the rack is between 35 and 36 C, until below 35 C', () => {
    const stored = [ev(T0 - 60, 'room_hot')];
    const first = load(feed(initialLiveState(), T0, { t: 35.3 }), stored);
    const second = feed(load(initialLiveState(), stored), T0, { t: 35.3 });
    for (let s of [first, second]) {
      expect(rack1(s)).toEqual([true, [1]]);
      s = feed(s, T0 + 5, { t: 34.9 });
      expect(rack1(s)).toEqual([false, []]);
      expect(s.events[0].type).toBe('room_hot_cleared');
    }
  });
  it('does not reopen an alarm that is cleared in the log or was seen normal live', () => {
    expect(rack1(load(feed(initialLiveState(), T0, { t: 35.3 }), [ev(T0 - 60, 'room_hot'), ev(T0 - 30, 'room_hot_cleared')]))[0]).toBe(false);
    let s = feed(initialLiveState(), T0, { t: 34.8 });
    s = feed(s, T0 + 5, { t: 35.1 });
    expect(rack1(load(s, [ev(T0 - 60, 'room_hot')]))[0]).toBe(false);
  });
  it('an unreadable sensor does not close the alarm', () => {
    const s = feed(initialLiveState(), T0, { t: 0 });
    expect(openHotRooms([ev(T0 - 60, 'room_hot')], s.readings)).toEqual([true, false, false]);
  });
  it('PLN: a fifth low reading in a row raises the alarm; an outage in the log shows at once', () => {
    const pm = (s: LiveState, ts: number, v: number) => liveReducer(s, { type: 'message', raw: JSON.stringify({ ...payload(ts), pm: { v, i: 0 } }), nowMs: nowOf(ts) });
    const down = (s: LiveState) => activeAlarms(s.latest, { state: 'online' }, s.eventState).some((a) => a.key === 'pln_down');
    let s = pm(initialLiveState(), T0, 224);
    const seen = [0, 0, 0, 0, 224, 0, 0, 0, 0, 0, 224].map((v, i) => { s = pm(s, T0 + 7 * (i + 1), v); return down(s); });
    expect(seen).toEqual([false, false, false, false, false, false, false, false, false, true, false]);

    const stored = [ev(T0 - 60, 'pln_down', null as never)];
    expect(down(pm(load(initialLiveState(), stored), T0, 0))).toBe(true);
    expect(down(load(pm(initialLiveState(), T0, 0), stored))).toBe(true);
    const back = pm(load(initialLiveState(), stored), T0, 224);
    expect([down(back), back.events[0].type]).toEqual([false, 'pln_restored']);
    expect(openPlnOutage(stored, back.readings)).toBe(false);
  });
  it('raises on a running fan or 36 C without stored events, also when loading failed', () => {
    const failed = liveReducer(initialLiveState(), { type: 'history', events: null });
    expect(failed.history).toBe('failed');
    expect(rack1(feed(failed, T0, { t: 31, k: 1 }))[0]).toBe(true);
    expect(rack1(feed(failed, T0, { t: 36 }))[0]).toBe(true);
    expect(rack1(feed(failed, T0, { t: 35.9 }))[0]).toBe(false);
  });
  it('lists an alarm once when the page opens during it', () => {
    let s = load(feed(initialLiveState(), T0, { t: 37 }), [ev(T0 - 60, 'room_hot')]);
    s = feed(s, T0 + 60, { t: 34 });
    const h = alarmHistory(s.events).filter((r) => r.alarm === 'room_hot' && r.room === 1);
    expect(h.map((r) => [r.phase, r.durationS])).toEqual([['cleared', 120], ['raised', 120]]);
  });
});

describe('diagnostics statistics', () => {
  it('computes average and maximum interval between new readings, ignoring duplicates and outages', () => {
    let s = initialLiveState();
    s = liveReducer(s, { type: 'broker', state: 'connected' });
    const arrivals = [0, 5, 10, 35];
    arrivals.forEach((a) => (s = feed(s, T0 + a, undefined, nowOf(T0) + a * 1000)));
    s = feed(s, T0 + 35, undefined, nowOf(T0) + 35_100); // duplicate
    expect(intervalStats(s.stats)).toEqual({ avgS: 35 / 3, maxS: 25 });
    s = liveReducer(s, { type: 'broker', state: 'offline' });
    s = liveReducer(s, { type: 'broker', state: 'connected' });
    s = feed(s, T0 + 200, undefined, nowOf(T0) + 200_000);
    expect(intervalStats(s.stats).maxS).toBe(25);
    expect(s.stats.duplicate).toBe(1);
  });
  it('reports no interval before two readings', () => {
    expect(intervalStats(feed(initialLiveState(), T0).stats)).toEqual({ avgS: null, maxS: null });
  });
  it('silent backfill is not counted', () => {
    const s = liveReducer(initialLiveState(), { type: 'message', raw: JSON.stringify(payload(T0)), nowMs: nowOf(T0), silent: true });
    expect(s.stats.received).toBe(0);
    expect(s.readings).toHaveLength(1);
  });
});

describe('new gateway payload (PZEM v/i/f only, PLN meter in pm)', () => {
  const next = (ts: number) =>
    JSON.stringify({
      timestamp: formatWib(ts),
      pzem: { v: 226.3, i: 0.051, f: 50 },
      pm: { v: 226.1, i: 0, f: 0 },
      md02: { '1': { temperature: 31.8, humidity: 67 }, '2': { temperature: 31.5, humidity: 66 }, '3': { temperature: 31.2, humidity: 65 } },
      control: { k1: 0, k2: 0, k3: 0 },
      mcbClosedStatus: 1,
    });

  it('is accepted, carries PLN fields, and leaves removed PZEM values null without alarms', () => {
    const s = liveReducer(initialLiveState(), { type: 'message', raw: next(T0), nowMs: nowOf(T0) });
    expect(s.stats.invalid).toBe(0);
    expect(s.latest).toMatchObject({ v: 226.3, i: 0.051, f: 50, pm_v: 226.1, pm_i: 0, pm_f: 0, p: null, e_wh: null, pf: null, pzem_alarm: null });
    expect(activeAlarms(s.latest, { state: 'online' })).toEqual([]);
  });

  it('still detects a frozen gateway when values are null', () => {
    let s = initialLiveState();
    for (let k = 0; k <= 30; k++) s = liveReducer(s, { type: 'message', raw: next(T0 + k * 5), nowMs: nowOf(T0 + k * 5) });
    expect(detectFrozen(s.readings)).toBe(true);
  });
});
