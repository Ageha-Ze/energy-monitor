import { describe, expect, it } from 'vitest';
import alarmsActive from 'energy-monitor-contract/fixtures/valid/telemetry.alarms-active.json';
import normal from 'energy-monitor-contract/fixtures/valid/telemetry.utility-normal.json';
import type { Telemetry } from '@/lib/contract';
import { nextFlashState, shouldFlash } from '@/lib/flash';
import { activeAlarms, type ActiveAlarm } from '@/lib/live';
import { documentTitle, worstAlarm } from '@/lib/title';

const base = normal as Telemetry;
const withAlarms = (a: Partial<Telemetry['alarms']>): Telemetry => ({
  ...base,
  alarms: { ...base.alarms, utility_down: false, battery_low: false, battery_critical: false, ...a },
});

describe('worstAlarm and documentTitle', () => {
  it('uses the page title without alarms', () => {
    expect(worstAlarm([])).toBeNull();
    expect(documentTitle('Sistem Daya', [])).toBe('Sistem Daya | Monitor Daya DC 12 V');
  });

  it('puts the only alarm first', () => {
    expect(documentTitle('Tren', activeAlarms(withAlarms({ utility_down: true })))).toBe('PLN padam · Monitor Daya DC');
  });

  it('prefers critical over warnings regardless of order', () => {
    const list = activeAlarms(withAlarms({ utility_down: true, battery_low: true, battery_critical: true }));
    expect(documentTitle('Alarm', [...list].reverse())).toBe('Baterai kritis · Monitor Daya DC');
  });

  it('ranks battery low above utility down among warnings', () => {
    const list = activeAlarms(withAlarms({ utility_down: true, battery_low: true }));
    expect(worstAlarm([...list].reverse())?.key).toBe('battery_low');
  });

  it('handles the contract fixture with alarms active', () => {
    const list: ActiveAlarm[] = activeAlarms(alarmsActive as Telemetry);
    const title = documentTitle('Sistem Daya', list);
    expect(title.endsWith(' · Monitor Daya DC')).toBe(true);
    expect(title).not.toMatch(/\u2014/);
  });
});

describe('shouldFlash', () => {
  it('flags a real change', () => {
    expect(shouldFlash('12,31', '12,35')).toBe(true);
  });
  it('ignores equal values', () => {
    expect(shouldFlash('12,31', '12,31')).toBe(false);
  });
  it('ignores first appearance and disappearance', () => {
    expect(shouldFlash(null, '12,31')).toBe(false);
    expect(shouldFlash(undefined, '12,31')).toBe(false);
    expect(shouldFlash('-', '12,31')).toBe(false);
    expect(shouldFlash('12,31', '-')).toBe(false);
    expect(shouldFlash('12,31', null)).toBe(false);
  });
});

describe('nextFlashState', () => {
  it('counts only highlighted changes and keeps identity when unchanged', () => {
    let s = { value: null as string | null, count: 0 };
    s = nextFlashState(s, '1,0');
    expect(s).toEqual({ value: '1,0', count: 0 });
    const same = nextFlashState(s, '1,0');
    expect(same).toBe(s);
    s = nextFlashState(s, '1,1');
    expect(s.count).toBe(1);
    s = nextFlashState(s, '-');
    expect(s).toEqual({ value: '-', count: 1 });
  });
});
