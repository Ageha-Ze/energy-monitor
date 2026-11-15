import { describe, expect, it } from 'vitest';
import {
  axisFormatterFor,
  formatAge,
  formatClock,
  formatDateTime,
  formatNumber,
  formatRuntime,
  formatSigned,
} from '@/lib/format';

describe('formatNumber', () => {
  it('uses decimal comma and fixed decimals', () => {
    expect(formatNumber(12.083, 2)).toBe('12,08');
    expect(formatNumber(96.4, 1)).toBe('96,4');
    expect(formatNumber(1234.5, 1)).toBe('1.234,5');
  });
  it('never shows negative zero', () => {
    expect(formatNumber(-0.001, 2)).toBe('0,00');
  });
  it('returns a dash for missing values', () => {
    expect(formatNumber(null)).toBe('-');
    expect(formatNumber(undefined)).toBe('-');
    expect(formatNumber(Number.NaN)).toBe('-');
  });
});

describe('formatSigned', () => {
  it('adds plus for positive (charging) and keeps minus', () => {
    expect(formatSigned(0.214, 2)).toBe('+0,21');
    expect(formatSigned(-1.96, 2)).toBe('-1,96');
    expect(formatSigned(0, 2)).toBe('0,00');
    expect(formatSigned(0.001, 2)).toBe('0,00');
  });
});

describe('formatRuntime', () => {
  it('formats minutes to hours and minutes', () => {
    expect(formatRuntime(191.2)).toBe('3 j 11 mnt');
    expect(formatRuntime(59.2)).toBe('59 mnt');
    expect(formatRuntime(0.4)).toBe('< 1 mnt');
    expect(formatRuntime(10080)).toBe('7 hr 0 j');
  });
  it('handles null (load below 0.5 W)', () => {
    expect(formatRuntime(null)).toBe('Tidak tersedia');
  });
});

describe('formatAge', () => {
  it('labels ages', () => {
    expect(formatAge(null)).toBe('belum ada data');
    expect(formatAge(1)).toBe('baru saja');
    expect(formatAge(12)).toBe('12 detik lalu');
    expect(formatAge(125)).toBe('2 menit lalu');
    expect(formatAge(7200)).toBe('2 jam lalu');
  });
});

describe('time in WIB', () => {
  // 1794707996 = 2026-11-15T01:59:56Z = 08:59:56 WIB
  it('formats clock and date in Asia/Jakarta', () => {
    expect(formatClock(1794707996)).toBe('08:59:56');
    expect(formatDateTime(1794707996)).toBe('15/11/2026 08:59:56 WIB');
  });
  it('picks axis format by span', () => {
    expect(axisFormatterFor(900)(1794707996)).toBe('08:59:56');
    expect(axisFormatterFor(3600)(1794707996)).toBe('08:59');
    expect(axisFormatterFor(7 * 86400)(1794707996)).toBe('15/11 08:59');
  });
});
