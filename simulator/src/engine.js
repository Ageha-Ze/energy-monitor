// Simulation engine without I/O: each tick returns the messages the device would publish.
import { createDevice } from './device.js';
import { createScenarioRunner } from './scenarios.js';

export const SCHEMA_VERSION = 1;

/**
 * Messages: { kind: 'telemetry' | 'event', ts, body (object) } or, for corrupted payloads,
 * { kind, ts, raw (string), corrupt (name), expect (bridge rejection code or 'DUPLICATE') }.
 */
export function createEngine({
  deviceId,
  bootId,
  fwVersion = '1.0.0-sim',
  intervalMs = 2000,
  timeFactor = null, // override; null = scenario value
  scenario,
  loop = false,
  initialSoc = 95,
  random = Math.random,
  log = () => {},
}) {
  const device = createDevice({ initialSoc, random });
  const runner = createScenarioRunner(scenario, { loop });
  let telemetrySeq = 0;
  let eventSeq = 0;
  let tPhys = 0;
  let scenarioFactor = scenario.timeFactor ?? 1;
  let bootMs = null;
  let lastTelemetry = null;
  const rssiBase = -60;

  const envelope = (nowMs) => ({
    schema_version: SCHEMA_VERSION,
    ts: Math.floor(nowMs / 1000),
    device_id: deviceId,
    boot_id: bootId,
  });

  function eventMessage(nowMs, type, detail, snapshot) {
    const body = { ...envelope(nowMs), seq: eventSeq++, type, detail, snapshot };
    return { kind: 'event', ts: body.ts, body };
  }

  function telemetryBody(nowMs, seq) {
    return {
      ...envelope(nowMs),
      seq,
      ...device.reading(),
      rssi: Math.max(-127, Math.min(0, Math.round(rssiBase + (random() * 2 - 1) * 4))),
      uptime_s: Math.floor((nowMs - bootMs) / 1000),
    };
  }

  function corruptMessages(nowMs, names) {
    const out = [];
    const nextSeq = telemetrySeq; // corrupted payloads do not consume seq
    const base = () => telemetryBody(nowMs, nextSeq);
    for (const name of names) {
      let raw;
      let kind = 'telemetry';
      let expect;
      switch (name) {
        case 'malformed_json':
          raw = JSON.stringify(base()).slice(0, 60);
          expect = 'INVALID_JSON';
          break;
        case 'missing_field': {
          const b = base();
          delete b.rssi;
          raw = JSON.stringify(b);
          expect = 'SCHEMA_INVALID';
          break;
        }
        case 'out_of_range':
          raw = JSON.stringify({ ...base(), soc_pct: 150 });
          expect = 'SCHEMA_INVALID';
          break;
        case 'duplicate_seq':
          if (!lastTelemetry) continue;
          raw = JSON.stringify(lastTelemetry);
          expect = 'DUPLICATE';
          break;
        case 'ts_milliseconds':
          raw = JSON.stringify({ ...base(), ts: nowMs });
          expect = 'SCHEMA_INVALID';
          break;
        case 'ts_too_old':
          raw = JSON.stringify({ ...base(), ts: Math.floor(nowMs / 1000) - 1000 });
          expect = 'TS_TOO_OLD';
          break;
        case 'unsupported_version':
          raw = JSON.stringify({ ...base(), schema_version: 2 });
          expect = 'UNSUPPORTED_SCHEMA_VERSION';
          break;
        case 'too_large':
          raw = JSON.stringify({ ...base(), padding: 'x'.repeat(1100) });
          expect = 'PAYLOAD_TOO_LARGE';
          break;
        case 'bad_event_type': {
          kind = 'event';
          const ev = eventMessage(nowMs, 'boot', '', snapshotNow());
          eventSeq -= 1; // do not consume event seq
          raw = JSON.stringify({ ...ev.body, type: 'explosion' });
          expect = 'SCHEMA_INVALID';
          break;
        }
        default:
          throw new Error(`Unknown corruption ${name}`);
      }
      out.push({ kind, ts: Math.floor(nowMs / 1000), raw, corrupt: name, expect });
    }
    return out;
  }

  function snapshotNow() {
    const r = device.reading();
    return {
      utility_v: r.utility.v,
      battery_v: r.battery.v,
      battery_i: r.battery.i,
      load_p: r.load_p,
      soc_pct: r.soc_pct,
      active_source: r.active_source,
    };
  }

  return {
    /** Called once after the first MQTT connect. Returns the boot event. */
    boot(nowMs, resetReason = 'POWERON') {
      bootMs = nowMs;
      return [eventMessage(nowMs, 'boot', `reset=${resetReason} fw=${fwVersion}`, snapshotNow())];
    },
    /** One telemetry interval. Returns { messages, wifi, notes, done }. */
    tick(nowMs) {
      if (bootMs === null) throw new Error('boot() must be called first');
      const messages = [];
      const notes = [];
      let wifi = null;
      let corrupt = [];
      if (runner.done) return { messages, wifi, notes, done: true };

      const { actions, done } = runner.advance(tPhys, device.view());
      for (const a of actions) {
        if (a.timeFactor !== undefined) scenarioFactor = a.timeFactor;
        if (a.utility !== undefined) device.setUtility(a.utility);
        if (a.adaptor !== undefined) device.setWeakAdaptor(a.adaptor === 'weak');
        if (a.load !== undefined) device.setLoadLevel(a.load);
        if (a.wifi) wifi = a.wifi;
        if (a.corrupt) corrupt = a.corrupt;
        if (a.note) notes.push(a.note);
      }
      if (done) return { messages, wifi, notes, done: true };

      const dtPhys = (intervalMs / 1000) * (timeFactor ?? scenarioFactor);
      for (const e of device.step(dtPhys)) messages.push(eventMessage(nowMs, e.type, e.detail, e.snapshot));
      tPhys += dtPhys;

      const body = telemetryBody(nowMs, telemetrySeq++);
      lastTelemetry = body;
      messages.push({ kind: 'telemetry', ts: body.ts, body });
      messages.push(...corruptMessages(nowMs, corrupt));
      return { messages, wifi, notes, done: false };
    },
    get device() {
      return device;
    },
    get physicalTimeS() {
      return tPhys;
    },
  };
}
