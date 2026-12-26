import { describe, expect, it } from 'vitest';

import { bringToToday, contractLife, marketClock, positionLife, withLatestPrice } from './reopen';
import type { SimulationWorkspace } from './types';

const saved = {
  symbol: 'RKLB', underlyingPrice: 67.62, valuationDate: '2026-07-17', dataSource: 'x', dataStatus: 'delayed', dataTimestamp: '2026-07-17T20:00:00Z',
  legs: [{ id: 'a', expiration: '2026-08-28' }],
  scenarios: [{ id: 's', targetPrice: 67.62, valuationDate: '2026-07-24' }],
  monteCarlo: { horizonDays: 7, steps: 7 },
} as unknown as SimulationWorkspace;
const quote = { price: 56.44, status: 'live' as const, asOf: '2026-08-03T20:00:00Z', provider: null };

describe('marketClock', () => {
  it('is on New York time, not on the reader\'s', () => {
    // Saturday 02:00 in Bangkok is Friday 15:00 in New York, with an hour left to trade.
    expect(marketClock(new Date('2026-08-28T19:00:00Z'))).toEqual({ today: '2026-08-28', closed: false });
    expect(marketClock(new Date('2026-08-28T20:00:00Z'))).toEqual({ today: '2026-08-28', closed: true });
  });

  it('knows the half days', () => {
    expect(marketClock(new Date('2026-11-27T17:59:00Z')).closed).toBe(false);
    expect(marketClock(new Date('2026-11-27T18:00:00Z')).closed).toBe(true);
  });
});

describe('contractLife', () => {
  it.each([
    ['2026-08-27', true, 'open'], ['2026-08-28', false, 'last-day'], ['2026-08-28', true, 'expired'], ['2026-08-29', false, 'expired'],
  ])('on %s with trading over = %s is %s', (today, closed, life) => {
    expect(contractLife('2026-08-28', { today, closed })).toBe(life);
  });

  it('counts everything as open before the clock is known', () => {
    expect(contractLife('2020-01-01', { today: '', closed: false })).toBe('open');
  });

  it('lets one ended contract end the position', () => {
    expect(positionLife([{ expiration: '2026-08-28' }, { expiration: '2027-01-15' }], { today: '2026-12-26', closed: true })).toBe('expired');
  });
});

describe('bringToToday', () => {
  it('counts from today and moves a target date that has passed', () => {
    const opened = bringToToday(saved, '2026-08-03');
    expect(opened.valuationDate).toBe('2026-08-03');
    expect(opened.scenarios[0].valuationDate).toBe('2026-08-04');
    expect(opened.monteCarlo).toMatchObject({ horizonDays: 1, steps: 1 });
  });

  it('keeps a target date still ahead', () => {
    const ahead = { ...saved, scenarios: [{ ...saved.scenarios[0], valuationDate: '2026-08-20' }] };
    expect(bringToToday(ahead, '2026-08-03').scenarios[0].valuationDate).toBe('2026-08-20');
  });

  it.each(['2026-08-28', '2026-12-26', '2026-07-17', ''])('leaves it as saved on %s', (today) => {
    expect(bringToToday(saved, today)).toBe(saved);
  });
});

describe('withLatestPrice', () => {
  it('moves the target only when it was the old price', () => {
    expect(withLatestPrice(saved, quote)).toMatchObject({ underlyingPrice: 56.44, dataStatus: 'live', scenarios: [{ targetPrice: 56.44 }] });
    const chosen = { ...saved, scenarios: [{ ...saved.scenarios[0], targetPrice: 80 }] };
    expect(withLatestPrice(chosen, quote)).toMatchObject({ underlyingPrice: 56.44, scenarios: [{ targetPrice: 80 }] });
  });

  it('changes nothing without a price', () => {
    expect(withLatestPrice(saved, { ...quote, price: null })).toBe(saved);
  });
});
