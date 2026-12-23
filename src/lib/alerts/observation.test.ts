import { describe, expect, it } from 'vitest';
import type { OverviewPrice } from '@/src/lib/overview/types';
import { canEvaluateAlert, targetObservation } from './observation';

const base = {
  symbol: 'AAPL',
  price: 200,
  change: 2,
  changePercent: 1,
  session: 'REGULAR',
  status: 'live',
  asOf: '2026-08-02T14:00:00.000Z',
  source: 'canonical-test',
  freshness: {
    status: 'realtime',
    asOf: '2026-08-02T14:00:00.000Z',
    maxAgeSeconds: 60,
  },
} as unknown as OverviewPrice;

describe('canonical target observations', () => {
  it('retains the accepted price, session, source and timestamp', () => {
    expect(targetObservation(base)).toEqual({
      price: 200,
      changePercent: 1,
      observedAt: '2026-08-02T14:00:00.000Z',
      session: 'regular',
      source: 'canonical-test',
    });
  });

  it('rejects stale and unavailable prices', () => {
    expect(targetObservation({
      ...base,
      freshness: { ...base.freshness!, status: 'stale' },
    })).toBeNull();
    expect(targetObservation({ ...base, status: 'unavailable' })).toBeNull();
  });

  it('keeps an unknown percentage unknown, and leaves percentage alerts unjudged', () => {
    const unknown = targetObservation({ ...base, changePercent: null });
    expect(unknown).toMatchObject({ price: 200, changePercent: null });
    // A 0 here would re-arm the alert and send the same news twice.
    expect(canEvaluateAlert('percent_change_up', unknown)).toBe(false);
    expect(canEvaluateAlert('percent_change_down', unknown)).toBe(false);
    // Price and earnings alerts never needed the percentage.
    expect(canEvaluateAlert('above', unknown)).toBe(true);
    expect(canEvaluateAlert('earnings', unknown)).toBe(true);
    expect(canEvaluateAlert('percent_change_up', targetObservation(base))).toBe(true);
  });

  it('keeps regular and extended sessions separate and rejects closed prices', () => {
    expect(targetObservation({ ...base, session: 'PRE' })?.session).toBe('pre-market');
    expect(targetObservation({ ...base, session: 'POST' })?.session).toBe('after-hours');
    expect(targetObservation({ ...base, session: 'CLOSED' })).toBeNull();
  });
});
