import { describe, expect, it } from 'vitest';
import normal from 'energy-monitor-contract/fixtures/valid/telemetry.utility-normal.json';
import discharging from 'energy-monitor-contract/fixtures/valid/telemetry.battery-discharging.json';
import type { Telemetry } from '@/lib/contract';
import { diagramState, diagramView, wireReversed } from '@/lib/diagram';
import { KIOSK_HASH, exitOnFullscreenChange, isKioskHash, kioskActive, kioskAllowed, withoutHash } from '@/lib/kiosk';

describe('kiosk hash', () => {
  it('accepts #kiosk with or without the hash sign, any case', () => {
    expect(isKioskHash(KIOSK_HASH)).toBe(true);
    expect(isKioskHash('kiosk')).toBe(true);
    expect(isKioskHash(' #KIOSK ')).toBe(true);
  });

  it('rejects empty and other hashes', () => {
    expect(isKioskHash('')).toBe(false);
    expect(isKioskHash(null)).toBe(false);
    expect(isKioskHash(undefined)).toBe(false);
    expect(isKioskHash('#')).toBe(false);
    expect(isKioskHash('#sld')).toBe(false);
    expect(isKioskHash('#kiosks')).toBe(false);
  });

  it('only applies on the power system page', () => {
    expect(kioskAllowed('/')).toBe(true);
    expect(kioskAllowed(null)).toBe(true);
    expect(kioskAllowed('/tren')).toBe(false);
    expect(kioskActive('#kiosk', '/')).toBe(true);
    expect(kioskActive('#kiosk', '/alarm')).toBe(false);
    expect(kioskActive('', '/')).toBe(false);
  });

  it('builds the URL without the hash', () => {
    expect(withoutHash('/', '')).toBe('/');
    expect(withoutHash('/', '?a=1')).toBe('/?a=1');
  });

  it('leaves kiosk only when fullscreen that we requested ends', () => {
    expect(exitOnFullscreenChange({ fullscreenNow: false, requestedByUs: true, kiosk: true })).toBe(true);
    expect(exitOnFullscreenChange({ fullscreenNow: true, requestedByUs: true, kiosk: true })).toBe(false);
    expect(exitOnFullscreenChange({ fullscreenNow: false, requestedByUs: false, kiosk: true })).toBe(false);
    expect(exitOnFullscreenChange({ fullscreenNow: false, requestedByUs: true, kiosk: false })).toBe(false);
  });
});

describe('diagramView', () => {
  it('shows placeholders without data', () => {
    const v = diagramView(null, false);
    expect(v.has).toBe(false);
    expect([v.pln.text, v.ch1.text, v.ch2.text, v.charger.text, v.battery.text]).toEqual(['-', '-', '-', '-', '-']);
    expect(v.utilityFeeds || v.batteryFeeds).toBe(false);
    expect(v.loadIcon).toBe('beban-off');
    expect(v.runtimeTone).toBe('idle');
  });

  it('on utility: PLN feeds, CH1 closed, CH2 open', () => {
    const v = diagramView(normal as Telemetry, false);
    expect(v.pln).toEqual({ text: 'Tersedia', tone: 'ok' });
    expect(v.ch1).toEqual({ text: 'Tertutup', tone: 'ok' });
    expect(v.ch2).toEqual({ text: 'Terbuka', tone: 'idle' });
    expect(v.utilityFeeds).toBe(true);
    expect(v.batteryFeeds).toBe(false);
  });

  it('on battery: battery feeds and is shown as discharging', () => {
    const t = discharging as Telemetry;
    const v = diagramView(t, false);
    expect(v.batteryFeeds).toBe(true);
    expect(v.utilityFeeds).toBe(false);
    expect(v.battery).toEqual({ text: 'Mengosongkan', tone: 'warn' });
    expect(v.ch2.text).toBe('Tertutup');
    expect(v.summary).toContain('baterai melalui relay CH2');
  });

  it('reverses only the battery branch while discharging', () => {
    const s = diagramState(discharging as Telemetry, false);
    expect(wireReversed('junctionIna', s)).toBe(true);
    expect(wireReversed('inaBattery', s)).toBe(true);
    expect(wireReversed('ch2Bus', s)).toBe(false);
    const n = diagramState(normal as Telemetry, false);
    expect(wireReversed('inaBattery', n)).toBe(false);
  });
});
