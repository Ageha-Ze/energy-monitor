import { describe, expect, it } from 'vitest';
import normal from 'energy-monitor-contract/fixtures/valid/telemetry.utility-normal.json';
import discharging from 'energy-monitor-contract/fixtures/valid/telemetry.battery-discharging.json';
import alarmsActive from 'energy-monitor-contract/fixtures/valid/telemetry.alarms-active.json';
import utilityDown from 'energy-monitor-contract/fixtures/valid/event.utility-down.json';
import utilityRestored from 'energy-monitor-contract/fixtures/valid/event.utility-restored.json';
import atsTransfer from 'energy-monitor-contract/fixtures/valid/event.ats-transfer.json';
import type { DeviceEvent, Telemetry } from '@/lib/contract';
import { alarmHistory, formatDuration } from '@/lib/alarms';
import { batteryTone, diagramState, diagramSummary, statusRows } from '@/lib/diagram';
import { fromWibInput, resolveExportWindow, toWibInput } from '@/lib/export-range';
import { classifyLink, toStoredEvent, type LinkInfo } from '@/lib/live';
import { NAV_ITEMS, isActivePath, navTitle } from '@/lib/nav';

const base = normal as Telemetry;
const t = (over: Partial<Telemetry> = {}): Telemetry => ({ ...base, ...over });
const online: LinkInfo = { state: 'online', label: 'Online', detail: '', ageS: 1 };

describe('diagramState', () => {
  it('shows everything dead and both relays open without data', () => {
    const s = diagramState(null, false);
    expect(s.hasData).toBe(false);
    expect(s.ch1Closed || s.ch2Closed).toBe(false);
    expect(Object.values(s.wires).every((w) => w === 'dead')).toBe(true);
  });

  it('on utility with charging: adaptor path and charger path flow, CH2 branch live only', () => {
    const s = diagramState(base, false);
    expect(s.ch1Closed).toBe(true);
    expect(s.ch2Closed).toBe(false);
    expect(s.charging).toBe(true);
    expect(s.wires.plnAdaptor).toBe('flow');
    expect(s.wires.ch1Bus).toBe('flow');
    expect(s.wires.busLoad).toBe('flow');
    expect(s.wires.chargerJunction).toBe('flow');
    expect(s.wires.inaBattery).toBe('flow');
    expect(s.batteryReverse).toBe(false);
    expect(s.wires.junctionCh2).toBe('live');
    expect(s.wires.ch2Bus).toBe('live');
    expect(s.animate).toBe(true);
  });

  it('on battery during outage: PLN side dead, battery flows towards the bus', () => {
    const d = discharging as Telemetry;
    const s = diagramState(d, false);
    expect(s.utilityUp).toBe(false);
    expect(s.ch2Closed).toBe(true);
    expect(s.wires.plnMain).toBe('dead');
    expect(s.wires.plnCharger).toBe('dead');
    expect(s.wires.inaCh1).toBe('dead');
    expect(s.wires.junctionCh2).toBe('flow');
    expect(s.wires.ch2Bus).toBe('flow');
    expect(s.wires.inaBattery).toBe('flow');
    expect(s.batteryReverse).toBe(true);
  });

  it('no load: bus energized but no flow to the load', () => {
    const s = diagramState(t({ load_p: 0, utility: { v: 12.1, i: 0, p: 0 }, battery: { v: 13.6, i: 0, p: 0 } }), false);
    expect(s.wires.busLoad).toBe('live');
    expect(s.wires.plnAdaptor).toBe('live');
    expect(s.wires.inaBattery).toBe('live');
  });

  it('stops animation when stale', () => {
    expect(diagramState(base, true).animate).toBe(false);
  });
});

describe('status rows and tones', () => {
  it('maps a normal sample to green cells', () => {
    const rows = statusRows(base, online);
    expect(rows.map((r) => r.key)).toEqual(['source', 'utility', 'battery', 'load', 'link']);
    expect(rows.every((r) => r.tone === 'ok')).toBe(true);
    expect(rows[0].value).toBe('PLN');
    expect(rows[3].detail).toContain('12 W');
  });

  it('flags outage, discharging, and offline link', () => {
    const offline = classifyLink({
      broker: 'connected',
      status: null,
      statusReceivedAtMs: null,
      latest: null,
      latestAdvancedAtMs: null,
      nowMs: 0,
    });
    const rows = statusRows(discharging as Telemetry, { ...offline, state: 'offline', label: 'Perangkat offline' });
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.source.value).toBe('Baterai');
    expect(by.source.tone).toBe('warn');
    expect(by.utility.tone).toBe('crit');
    expect(by.link.tone).toBe('crit');
  });

  it('uses idle cells without data', () => {
    const rows = statusRows(null, { state: 'waiting', label: 'Menunggu data', detail: '', ageS: null });
    expect(rows.every((r) => r.tone === 'idle')).toBe(true);
  });

  it('battery tone follows alarm flags', () => {
    expect(batteryTone(null)).toBe('idle');
    expect(batteryTone(base)).toBe('ok');
    expect(batteryTone(alarmsActive as Telemetry)).toBe('crit');
    expect(batteryTone(t({ alarms: { utility_down: false, battery_low: true, battery_critical: false } }))).toBe('warn');
  });

  it('summary sentence has no em dash', () => {
    for (const s of [diagramSummary(null), diagramSummary(base), diagramSummary(discharging as Telemetry)]) {
      expect(s).not.toContain(String.fromCharCode(0x2014));
    }
  });
});

describe('alarmHistory', () => {
  const down = toStoredEvent(utilityDown as DeviceEvent, 0);
  const restored = toStoredEvent(
    { ...(utilityRestored as DeviceEvent), boot_id: down.boot_id, device_id: down.device_id, ts: down.ts + 125, seq: down.seq + 5 },
    0,
  );
  const ats = toStoredEvent(atsTransfer as DeviceEvent, 0);

  it('keeps only alarm events, newest first, and pairs raise with clear', () => {
    const h = alarmHistory([down, ats, restored]);
    expect(h.map((r) => r.phase)).toEqual(['cleared', 'raised']);
    expect(h[0].durationS).toBe(125);
    expect(h[1].durationS).toBe(125);
    expect(h[1].severity).toBe('warning');
  });

  it('does not pair across boots', () => {
    const other = { ...restored, boot_id: 'ffffffff' };
    const h = alarmHistory([down, other]);
    expect(h.every((r) => r.durationS === null)).toBe(true);
  });

  it('formats durations', () => {
    expect(formatDuration(null)).toBe('-');
    expect(formatDuration(45)).toBe('45 dtk');
    expect(formatDuration(125)).toBe('2 mnt 5 dtk');
    expect(formatDuration(7500)).toBe('2 j 5 mnt');
  });
});

describe('export range', () => {
  it('round trips WIB input values', () => {
    const ts = 1794707940; // multiple of 60
    expect(fromWibInput(toWibInput(ts))).toBe(ts);
  });

  it('interprets input as WIB (UTC+7)', () => {
    expect(fromWibInput('2026-11-15T07:00')).toBe(Date.UTC(2026, 10, 15, 0, 0) / 1000);
    expect(toWibInput(Date.UTC(2026, 10, 15, 0, 0) / 1000)).toBe('2026-11-15T07:00');
  });

  it('rejects invalid dates', () => {
    expect(fromWibInput('')).toBeNull();
    expect(fromWibInput('2026-02-31T10:00')).toBeNull();
    expect(fromWibInput('2026-11-15T24:00')).toBeNull();
  });

  it('validates custom ranges', () => {
    expect(resolveExportWindow({ mode: 'custom', from: '2026-11-15T10:00', to: '2026-11-15T09:00' }).ok).toBe(false);
    expect(resolveExportWindow({ mode: 'custom', from: '', to: '2026-11-15T09:00' }).ok).toBe(false);
    const r = resolveExportWindow({ mode: 'custom', from: '2026-11-15T09:00', to: '2026-11-15T10:00' });
    expect(r.ok && r.to - r.from).toBe(3600);
  });

  it('uses aligned preset windows', () => {
    const r = resolveExportWindow({ mode: 'preset', preset: '1h', nowS: 1794708001 });
    expect(r.ok && r.to - r.from).toBe(3600);
  });
});

describe('nav', () => {
  it('matches root exactly and sections by prefix', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/', '/tren')).toBe(false);
    expect(isActivePath('/tren', '/tren/')).toBe(true);
    expect(isActivePath('/alarm', '/alarmx')).toBe(false);
    expect(navTitle('/ekspor')).toBe('Ekspor CSV');
    expect(navTitle(null)).toBe('Sistem Daya');
  });

  it('labels have no em dash or numbered prefixes', () => {
    for (const i of NAV_ITEMS) {
      expect(i.label).not.toContain(String.fromCharCode(0x2014));
      expect(i.label).not.toMatch(/^\d{2}\b/);
    }
  });
});
