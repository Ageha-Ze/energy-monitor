import { describe, expect, it } from 'vitest';
import { EVENT_TYPE_LABEL, displayDetail, roomLabel } from '@/lib/event-labels';

describe('displayDetail', () => {
  it('replaces the whole word ruang with rack', () => {
    expect(displayDetail('Suhu ruang 3 naik ke 36,2 derajat C')).toBe('Suhu rack 3 naik ke 36,2 derajat C');
  });
  it('keeps a capital first letter', () => {
    expect(displayDetail('Ruang 1 panas')).toBe('Rack 1 panas');
    expect(displayDetail('RUANG 4')).toBe('RACK 4');
  });
  it('leaves other words and text without ruang alone', () => {
    expect(displayDetail('keruangan ruangan')).toBe('keruangan ruangan');
    expect(displayDetail('MCB trip')).toBe('MCB trip');
  });
  it('labels use rack and fan', () => {
    expect(roomLabel(2)).toBe('Rack 2');
    expect(EVENT_TYPE_LABEL.fan_on).toBe('Kipas menyala');
    expect(EVENT_TYPE_LABEL.room_hot).toBe('Rack panas');
  });
});
