import { describe, expect, it } from 'vitest';
import {
  axisIndexOf, axisUnits, canAddParam, cardTitle, defaultCards, hasTemperature, loadCards, moveCard, newCardId, parseCards, sanitizeParams, toggleParam,
} from '@/lib/trend-cards';
import { TREND_PARAMS, getParam } from '@/lib/trend-params';
import { emptyKeys } from '@/lib/series';

describe('catalog', () => {
  it('has unique ids and colours and an accessor per param', () => {
    expect(new Set(TREND_PARAMS.map((x) => x.id)).size).toBe(TREND_PARAMS.length);
    expect(new Set(TREND_PARAMS.map((x) => x.color)).size).toBe(TREND_PARAMS.length);
    const row = { t1: 31.5, v: 220 } as never;
    expect(getParam('temp1')?.accessor(row)).toBe(31.5);
    expect(getParam('pzem_v')?.accessor(row)).toBe(220);
    expect(getParam('pln_v')?.accessor({ pm_v: 226 } as never)).toBe(226);
  });
});

describe('default config', () => {
  it('only references catalog params and respects the unit limit', () => {
    for (const c of defaultCards()) {
      expect(sanitizeParams(c.params)).toEqual(c.params);
    }
    expect(defaultCards().map((c) => c.id)).toEqual(['pue', 'suhu', 'lembab', 'tegangan-banding', 'arus-banding']);
  });
});

describe('axis planning', () => {
  it('assigns left/right axes by first appearance of a unit', () => {
    const ids = ['pzem_v', 'pzem_i', 'pzem_v'];
    expect(axisUnits(ids)).toEqual(['V', 'A']);
    expect(axisIndexOf(ids, 'pzem_v')).toBe(0);
    expect(axisIndexOf(ids, 'pzem_i')).toBe(1);
    expect(axisIndexOf(ids, 'nope')).toBe(-1);
  });

  it('blocks a third unit but allows same-unit params', () => {
    const ids = ['pzem_v', 'temp1'];
    expect(canAddParam(ids, 'temp2')).toBe(true);
    expect(canAddParam(ids, 'pzem_i')).toBe(false);
    expect(canAddParam(ids, 'unknown')).toBe(false);
    expect(toggleParam(ids, 'hum1')).toEqual(ids);
    expect(toggleParam(ids, 'temp1')).toEqual(['pzem_v']);
    expect(toggleParam(['pzem_v'], 'pzem_i')).toEqual(['pzem_v', 'pzem_i']);
  });

  it('detects temperature params', () => {
    expect(hasTemperature(['pzem_v', 'temp3'])).toBe(true);
    expect(hasTemperature(['pzem_v', 'hum1'])).toBe(false);
  });
});

describe('parseCards', () => {
  it('returns null for missing or broken input', () => {
    expect(parseCards(null)).toBeNull();
    expect(parseCards('{oops')).toBeNull();
    expect(parseCards('{"a":1}')).toBeNull();
    expect(parseCards('[1,2]')).toBeNull();
  });

  it('drops unknown params, duplicates, third units and duplicate ids', () => {
    const json = JSON.stringify([
      { id: 'a', title: '  Judul  ', params: ['pzem_v', 'bogus', 'pzem_v', 'pzem_i', 'temp1'] },
      { id: 'a', params: ['hum1'] },
      { id: 'b', params: 'x' },
    ]);
    expect(parseCards(json)).toEqual([
      { id: 'a', title: 'Judul', params: ['pzem_v', 'pzem_i'] },
      { id: 'b', params: [] },
    ]);
  });

  it('keeps an intentionally empty list', () => {
    expect(parseCards('[]')).toEqual([]);
  });
});

describe('loadCards', () => {
  const mine = JSON.stringify([{ id: 'a', title: 'Punyaku', params: ['temp1'] }]);
  it('keeps an older saved layout and puts PUE in front', () => {
    expect(loadCards(null, mine).map((c) => c.id)).toEqual(['pue', 'a']);
  });
  it('uses the current layout as is, also without PUE', () => {
    expect(loadCards(mine, mine).map((c) => c.id)).toEqual(['a']);
    expect(loadCards(null, null)).toEqual(defaultCards());
  });
});

describe('helpers', () => {
  it('builds titles', () => {
    expect(cardTitle({ id: 'x', title: 'Mine', params: [] })).toBe('Mine');
    expect(cardTitle({ id: 'x', params: [] })).toBe('Kartu baru');
    expect(cardTitle({ id: 'x', params: ['pzem_v', 'pzem_i'] })).toBe('Tegangan PZEM dan Arus PZEM');
    expect(cardTitle({ id: 'x', params: ['temp1', 'temp2', 'temp3'] })).toBe('3 parameter');
  });

  it('moves cards within bounds', () => {
    const c = [{ id: 'a', params: [] }, { id: 'b', params: [] }, { id: 'c', params: [] }];
    expect(moveCard(c, 0, 1).map((x) => x.id)).toEqual(['b', 'a', 'c']);
    expect(moveCard(c, 0, -1).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(moveCard(c, 2, 1).map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('generates unused ids', () => {
    expect(newCardId([{ id: 'kartu-2', params: [] }])).toBe('kartu-3');
  });
});

describe('emptyKeys', () => {
  it('lists series without any value in the range', () => {
    const rows = [{ v: 1, p: null, pm_v: null }, { v: null, p: null, pm_v: 220 }] as never;
    expect(emptyKeys(rows, ['v', 'p', 'pm_v'])).toEqual(['p']);
  });
});
