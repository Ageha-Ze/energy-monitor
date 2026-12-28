import { describe, expect, it } from 'vitest';
import type { Reading } from '@/lib/contract';
import { fanStatus, plnRows, pzemRows, singleLineState, upsRows } from '@/lib/single-line';

const base: Reading = {
  ts: 1, ts_wib: '2026-12-20 10:00:00', v: 220, i: 0.5, p: 90, e_wh: 100, f: 50, pf: 0.9, pzem_alarm: 0,
  t1: 30, h1: 60, t2: 31, h2: 61, t3: 32, h3: 62, k1: 0, k2: 0, k3: 0, mcb: 1, fan1: 0, fan2: 0, fan3: 0, extra: null, pm_v: 221, pm_i: null, pm_f: null,
};
const ok = { stale: false, frozen: false };
const mk = (o: Partial<Reading>): Reading => ({ ...base, ...o });

describe('singleLineState', () => {
  it('PLN outage on UPS power: PLN Padam, load stays energized', () => {
    const s = singleLineState(mk({ pm_v: 3 }), ok);
    expect([s.pln, s.plnText, s.load]).toEqual(['off', 'Padam', 'on']);
    expect([s.wires.plnUps, s.wires.upsPzem, s.wires.cbBus]).toEqual(['off', 'on', 'on']);
  });
  it('UPS shows Backup with the PLN alarm, only while it feeds the load', () => {
    const out = mk({ pm_v: 0 });
    expect(singleLineState(out, { ...ok, plnDown: true }).upsText).toBe('Backup');
    expect(singleLineState(out, { ...ok, plnDown: false }).upsText).toBeNull();
    expect(singleLineState(mk({}), { ...ok, plnDown: false }).upsText).toBeNull();
    expect(singleLineState(mk({ pm_v: 0, v: 0 }), { ...ok, plnDown: true }).upsText).toBeNull();
    expect(singleLineState(out, { stale: true, frozen: false, plnDown: true }).upsText).toBeNull();
  });
  it('no PLN meter value: PLN unknown, not guessed from PZEM', () => {
    const s = singleLineState(mk({ pm_v: null }), ok);
    expect([s.pln, s.load]).toEqual(['unknown', 'on']);
  });
  it('normal: energized through CB01 and to the racks, no fan spinning', () => {
    const s = singleLineState(base, ok);
    expect(s.pln).toBe('on');
    expect(s.wires.pzemCb).toBe('on');
    expect(s.wires.cbBus).toBe('on');
    expect(s.wires.rack1).toBe('on');
    expect(s.rooms.every((x) => !x.fanSpinning && !x.cmd)).toBe(true);
    expect(s.dim).toBe(false);
  });

  it('fans on: fan spins, rack branches stay energized', () => {
    const s = singleLineState(mk({ k1: 1, fan1: 1, k2: 1, fan2: 1, t1: 36.5 }), ok);
    expect(s.wires.rack1).toBe('on');
    expect(s.rooms[0].fanSpinning).toBe(true);
    expect(s.rooms[0].fanText).toBe('Menyala');
    expect(s.rooms[0].hot).toBe(true);
    expect(s.rooms[2].fanSpinning).toBe(false);
    expect(s.wires.rack3).toBe('on');
  });

  it('CB01 open with fan on: fan commanded, nothing after CB01 energized', () => {
    const s = singleLineState(mk({ mcb: 0, k1: 1, k3: 1 }), ok);
    expect(s.mcbClosed).toBe(false);
    expect(s.mcbText).toBe('Terputus');
    expect(s.mcbTone).toBe('crit');
    expect(s.wires.pzemCb).toBe('on');
    expect(s.wires.cbBus).toBe('off');
    expect(s.rooms[0].cmd).toBe(true);
    expect(s.rooms[0].blocked).toBe(true);
    expect(s.rooms[0].fanText).toBe('MCB trip');
    expect(s.wires.rack1).toBe('off');
    expect(s.rooms[1].blocked).toBe(false);
    expect(s.rooms[0].fanSpinning).toBe(false);
  });

  it('only some fans on', () => {
    const s = singleLineState(mk({ k2: 1, fan2: 1 }), ok);
    expect(s.rooms.map((x) => x.cmd)).toEqual([false, true, false]);
    expect(s.rooms.map((x) => x.fanSpinning)).toEqual([false, true, false]);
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
    expect(s.wires.cbBus).toBe('unknown');
    expect(s.dim).toBe(true);
  });

  it('frozen data: still drawn but faded with a note', () => {
    const s = singleLineState(base, { stale: true, frozen: true });
    expect(s.known).toBe(true);
    expect(s.dim).toBe(true);
    expect(s.pln).toBe('on');
    expect(s.note).toContain('tidak update');
  });

  it('v = 0: PLN off, every segment dead', () => {
    const s = singleLineState(mk({ v: 0, pm_v: 0, k1: 1 }), ok);
    expect(s.pln).toBe('off');
    expect(s.plnTone).toBe('crit');
    expect(s.wires.plnUps).toBe('off');
    expect(s.wires.pzemCb).toBe('off');
    expect(s.wires.cbBus).toBe('off');
    expect(s.wires.rack1).toBe('off');
  });

  it('hot follows the running fan or 36 C, and the live state when given', () => {
    expect(singleLineState(mk({ t1: 34, k1: 1, fan1: 1 }), ok).rooms[0].hot).toBe(true);
    expect(singleLineState(mk({ t1: 36 }), ok).rooms[0].hot).toBe(true);
    expect(singleLineState(mk({ t1: 35.5 }), ok).rooms[0].hot).toBe(false);
    expect(singleLineState(mk({ t1: 35.5 }), { ...ok, hot: [true, false, false] }).rooms[0].hot).toBe(true);
    expect(singleLineState(mk({ t1: 37 }), { stale: true, frozen: false, hot: [true, false, false] }).rooms[0].hot).toBe(false);
  });

  it('unreadable sensor: hot false', () => {
    const s = singleLineState(mk({ t3: null }), ok);
    expect(s.rooms[2].temp).toBeNull();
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

describe('meter rows', () => {
  const fresh = { ...base, p: null, e_wh: null, pf: null, pzem_alarm: null, pm_v: 226.1, pm_i: 0, pm_f: 0 };
  it('shows the three PLN meter values, zero frequency included', () => {
    expect(plnRows(fresh)).toEqual([['Tegangan', '226,1', 'V'], ['Arus', '0,000', 'A'], ['Daya aktif', '0,0', 'W'], ['Frekuensi', '0,0', 'Hz']]);
    expect(plnRows({ ...fresh, pm_f: null }).map((r) => r[0])).toEqual(['Tegangan', 'Arus', 'Daya aktif']);
    expect(plnRows(null).map((r) => r[1])).toEqual(['-', '-', '-']);
  });
  it('UPS: input from PLN meter, output from PZEM, unknown specs stay empty', () => {
    expect(upsRows({ ...fresh, v: 224.6, f: 50 }).map((r) => r[1])).toEqual(['226,1', '224,6', '-', '-', '-', '50,0']);
    expect(pzemRows({ ...fresh, v: 220, i: 0.5 })[2]).toEqual(['Daya aktif', '110,0', 'W']);
  });
  it('hides PZEM power, energy and power factor when absent', () => {
    expect(pzemRows(fresh).map((r) => r[0])).toEqual(['Tegangan', 'Arus', 'Daya aktif', 'Frekuensi']);
    expect(pzemRows(null).map((r) => r[0])).toEqual(['Tegangan', 'Arus', 'Daya aktif', 'Frekuensi']);
    expect(pzemRows(base).map((r) => r[0])).toEqual(['Tegangan', 'Arus', 'Daya aktif', 'Energi', 'Frekuensi', 'Faktor daya']);
  });
});
