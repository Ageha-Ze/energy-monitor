import { describe, expect, it } from 'vitest';
import {
  describeError,
  errorEnvelope,
  httpStatusFor,
  isApiEnvelope,
  isAppsScriptEnvelope,
  nextAttemptMs,
  remoteErrorMessage,
  retryDelayMs,
  upstreamHttpErrorCode,
} from '@/lib/api';
import { TtlCache } from '@/lib/ttl-cache';


describe('api envelope', () => {
  it('recognizes contract replies', () => {
    expect(isApiEnvelope({ ok: true, data: {}, meta: {} })).toBe(true);
    expect(isApiEnvelope(errorEnvelope('INVALID_PARAM', 'x', false, 1))).toBe(true);
    expect(isApiEnvelope({ ok: false, error: { code: 'NOPE', message: '' }, meta: {} })).toBe(false);
    expect(isApiEnvelope('<html>')).toBe(false);
  });
  it('maps codes to HTTP status', () => {
    expect(httpStatusFor('INVALID_PARAM')).toBe(400);
    expect(httpStatusFor('RANGE_TOO_LARGE')).toBe(413);
    expect(httpStatusFor('UNAUTHORIZED')).toBe(502);
    expect(httpStatusFor('LOCK_TIMEOUT')).toBe(503);
    expect(httpStatusFor('UPSTREAM_UNAVAILABLE')).toBe(503);
    expect(httpStatusFor('INTERNAL')).toBe(502);
  });
  it('UPSTREAM_UNAVAILABLE is a route code, never an Apps Script code', () => {
    const e = errorEnvelope('UPSTREAM_UNAVAILABLE', 'x', true, 1);
    expect(isApiEnvelope(e)).toBe(true);
    expect(isAppsScriptEnvelope(e)).toBe(false);
    expect(isAppsScriptEnvelope(errorEnvelope('LOCK_TIMEOUT', 'x', true, 1))).toBe(true);
  });
  it('classifies upstream HTTP failures', () => {
    expect(upstreamHttpErrorCode(500)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(503)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(429)).toBe('UPSTREAM_UNAVAILABLE');
    expect(upstreamHttpErrorCode(401)).toBe('INTERNAL');
    expect(upstreamHttpErrorCode(404)).toBe('INTERNAL');
  });
});

describe('config, ranges, cache', () => {
  it('expires and evicts entries', () => {
    const c = new TtlCache<number>(2);
    c.set('a', 1, 1000, 0);
    expect(c.get('a', 999)).toBe(1);
    expect(c.get('a', 1000)).toBeUndefined();
    c.set('a', 1, 1000, 0);
    c.set('b', 2, 1000, 0);
    c.set('c', 3, 1000, 0);
    expect(c.size).toBe(2);
    expect(c.get('a', 1)).toBeUndefined();
    c.set('z', 9, 0, 0);
    expect(c.get('z', 0)).toBeUndefined();
  });
});

describe('remote retry text (R-10)', () => {
  it('backoff grows and is capped', () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([5000, 10000, 20000, 40000, 60000, 60000]);
  });
  it('schedules a retry only for retryable errors or periodic refresh', () => {
    expect(nextAttemptMs(true, 0, 0)).toBe(5000);
    expect(nextAttemptMs(true, 5, 30_000)).toBe(30_000);
    expect(nextAttemptMs(false, 0, 0)).toBeNull();
    expect(nextAttemptMs(false, 0, 60_000)).toBe(60_000);
  });
  it('mentions a retry only when one is scheduled', () => {
    expect(describeError('UPSTREAM_UNAVAILABLE')).not.toMatch(/Dicoba/);
    expect(describeError('LOCK_TIMEOUT')).not.toMatch(/Dicoba/);
    expect(remoteErrorMessage('UPSTREAM_UNAVAILABLE', null)).not.toMatch(/Dicoba/);
    expect(remoteErrorMessage('UPSTREAM_UNAVAILABLE', 10_000)).toBe(
      'Apps Script sedang tidak terjangkau. Dicoba lagi otomatis dalam 10 detik.',
    );
  });
});
