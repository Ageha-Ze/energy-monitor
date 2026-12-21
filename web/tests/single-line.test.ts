import { describe, expect, it } from 'vitest';
import type { Reading } from '@/lib/contract';
import { fanStatus, singleLineState } from '@/lib/single-line';

const base: Reading = {
  ts: 1, ts_wib: '2026-12-20 10:00:00', v: 220, i: 0.5, p: 90, e_wh: 100, f: 50, pf: 0.9, pzem_alarm: 0,
  t1: 30, h1: 60, t2: 31, h2: 61, t3: 32, h3: 62, k1: 0, k2: 0, k3: 0, mcb: 1, fan1: 0, fan2: 0, fan3: 0, extra: null,
};
const ok = { stale: false, frozen: false };
const mk = (o: Partial<Reading>): Reading => ({ ...base, ...o });

describe('singleLineState', () => {
  it('normal: energized up to the MCB, fan segments off, no fan spinning', () => {
    const s = singleLineState(base, ok);
    expect(s.pln).toBe('on');
    expect(s.wires.pzemMcb).toBe('on');
    expect(s.wires.mcbBus).toBe('on');
    expect(s.wires.mcbFan1).toBe('off');
    expect(s.rooms.every((x) => !x.fanSpinning && !x.cmd)).toBe(true);
    expect(s.dim).toBe(false);
    expect(s.wires.data2).toBe('on');
  });

  it('fans on: fan segment energized and fan spins', () => {
    const s = singleLineState(mk({ k1: 1, fan1: 1, k2: 1, fan2: 1, t1: 36.5 }), ok);
    expect(s.wires.mcbFan1).toBe('on');
    expect(s.rooms[0].fanSpinning).toBe(true);
    expect(s.rooms[0].fanText).toBe('Menyala');
    expect(s.rooms[0].hot).toBe(true);
    expect(s.rooms[2].fanSpinning).toBe(false);
    expect(s.wires.mcbFan3).toBe('off');
  });

  it('MCB trip with fan on: fan commanded, nothing after the MCB energized', () => {
    const s = singleLineState(mk({ mcb: 0, k1: 1, k3: 1 }), ok);
    expect(s.mcbClosed).toBe(false);
    expect(s.mcbText).toBe('Trip');
    expect(s.mcbTone).toBe('crit');
    expect(s.wires.pzemMcb).toBe('on');
    expect(s.wires.mcbBus).toBe('off');
    expect(s.rooms[0].cmd).toBe(true);
    expect(s.rooms[0].blocked).toBe(true);
    expect(s.rooms[0].fanText).toBe('MCB trip');
    expect(s.wires.mcbFan1).toBe('off');
    expect(s.rooms[1].blocked).toBe(false);
    expect(s.rooms[0].fanSpinning).toBe(false);
  });

  it('only some fans on', () => {
    const s = singleLineState(mk({ k2: 1, fan2: 1 }), ok);
    expect(s.wires.mcbFan1).toBe('off');
    expect(s.wires.mcbFan2).toBe('on');
    expect(s.wires.mcbFan3).toBe('off');
    expect(s.rooms.map((x) => x.cmd)).toEqual([false, true, false]);
  });

  it('no data: everything unknown and faded', () => {
    const s = singleLineState(null, ok);
    expect(s.known).toBe(false);
    expect(s.dim).toBe(true);
    expect(s.pln).toBe('unknown');
    expect(Object.values(s.wires).every((w) => w === 'unknown')).toBe(true);
    expect(s.rooms[0].fanText).toBe('-');
    expect(s.note).not.toBeNull();
  });

  it('offline or stale data: unknown, not energized', () => {
    const s = singleLineState(base, { stale: true, frozen: false });
    expect(s.pln).toBe('unknown');
    expect(s.wires.mcbBus).toBe('unknown');
    expect(s.dim).toBe(true);
  });

  it('frozen data: still drawn but faded with a note', () => {
    const s = singleLineState(base, { stale: true, frozen: true });
    expect(s.known).toBe(true);
    expect(s.dim).toBe(true);
    expect(s.pln).toBe('on');
    expect(s.note).toContain('tidak update');
  });

  it('v = 0: PLN off, every segment before and after dead', () => {
    const s = singleLineState(mk({ v: 0, k1: 1 }), ok);
    expect(s.pln).toBe('off');
    expect(s.plnTone).toBe('crit');
    expect(s.wires.plnUps).toBe('off');
    expect(s.wires.pzemPsu).toBe('off');
    expect(s.wires.mcbBus).toBe('off');
    expect(s.wires.mcbFan1).toBe('off');
  });

  it('unreadable sensor: data line off, hot false', () => {
    const s = singleLineState(mk({ t3: null }), ok);
    expect(s.wires.data3).toBe('off');
    expect(s.rooms[2].hot).toBe(false);
  });
});

describe('fanStatus', () => {
  it('Menyala, Mati and MCB trip', () => {
    expect(fanStatus(true, true, true).text).toBe('Menyala');
    expect(fanStatus(false, false, true).text).toBe('Mati');
    expect(fanStatus(false, false, false).text).toBe('Mati');
    expect(fanStatus(true, false, false)).toEqual({ text: 'MCB trip', tone: 'crit' });
  });
});
