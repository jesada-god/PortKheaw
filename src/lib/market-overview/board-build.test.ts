import { describe, expect, it } from 'vitest';
import { buildBoardItem, sessionStateAt, thinPoints, type MarketChart } from './board-build';
import { boardInstrumentByKey, type BoardKey } from './board-catalog';
import { BOARD_RANGES } from './board-types';

const sec = (iso: string) => Date.parse(iso) / 1_000;
const NOW = new Date('2026-12-23T19:35:00Z');

function chart(patch: Partial<MarketChart>, rows: Array<[string, number | null]> = []): MarketChart {
  return {
    price: null, time: sec('2026-12-23T19:35:00Z'), previousClose: null, shortName: null,
    timeZone: 'America/New_York', dayHigh: null, dayLow: null, yearHigh: null, yearLow: null, regular: null,
    ...patch, rows: rows.map(([iso, close]) => ({ time: sec(iso), close })),
  };
}

function build(key: BoardKey, intraday: MarketChart, daily: MarketChart | null, contract?: MarketChart, now = NOW) {
  return buildBoardItem({ instrument: boardInstrumentByKey(key), intraday, daily, contract, now });
}

/** NVDA-style hole: the 22nd arrived with no close. */
const NDX_DAILY = chart({}, [
  ['2025-12-23T14:30:00Z', 25587.83], ['2026-11-23T14:30:00Z', 26746.1], ['2026-12-16T14:30:00Z', 26252.68],
  ['2026-12-18T14:30:00Z', 27600], ['2026-12-21T14:30:00Z', 27897.92], ['2026-12-22T14:30:00Z', null],
  ['2026-12-23T14:30:00Z', 27771.4],
]);
const NDX_LIVE = chart({ price: 27771.4, previousClose: 27528.256 }, [
  ['2026-12-23T14:30:00Z', 27480], ['2026-12-23T17:00:00Z', 27650],
]);

describe('a percentage and its line are the same two prices', () => {
  it('on every range, for the day the 22 December close went missing', () => {
    const item = build('NDX', NDX_LIVE, NDX_DAILY);
    expect(item.series['1D']).toMatchObject({ basePrice: 27528.256, baseDate: '2026-12-22' });
    expect(item.series['1D']!.changePercent).toBeCloseTo(0.88, 2);
    for (const range of BOARD_RANGES) {
      const series = item.series[range]!;
      const end = series.points.at(-1)![1];
      expect(end, range).toBe(item.price);
      expect(series.changePercent, range).toBeCloseTo((end / series.basePrice - 1) * 100, 10);
      if (range !== '1D') expect(series.points[0]![1], range).toBe(series.basePrice);
    }
    // The dropped day is put back on the longer lines from the verified close.
    expect(item.series['1W']!.points.map(([, value]) => value)).toContain(27528.256);
  });

  it('has no 1-day line and no percentage without a trustworthy close', () => {
    const item = build('NDX', { ...NDX_LIVE, previousClose: null }, NDX_DAILY);
    expect(item.price).toBe(27771.4);
    expect(item.series['1D']).toBeNull();
    expect(item.series['1W']).not.toBeNull();
  });

  it('refuses two official closes that disagree', () => {
    const daily = chart({}, [['2026-12-22T14:30:00Z', 27000]]);
    expect(build('NDX', NDX_LIVE, daily).series['1D']).toBeNull();
  });
});

describe('the low and high of the day', () => {
  // Recorded from the provider on Christmas Day 2026.
  const closed = chart({
    price: 14.82, time: sec('2026-12-24T18:15:00Z'), previousClose: 14.82, timeZone: 'America/Chicago', dayLow: 14.82, dayHigh: 14.82,
  });
  const day = (row: { high: number | null; low: number | null }) => ({
    ...chart({ timeZone: 'America/Chicago' }), rows: [{ time: sec('2026-12-24T08:15:00Z'), close: 14.82, ...row }],
  });
  const now = new Date('2026-12-26T18:00:00Z');

  it('come from the last trading day when the provider has reset them', () => {
    expect(build('VIX', closed, day({ high: 15.69, low: 14.69 }), undefined, now)).toMatchObject({ dayLow: 14.69, dayHigh: 15.69 });
  });

  it('are unknown, not one price twice, when that day has no range', () => {
    expect(build('VIX', closed, day({ high: null, low: null }), undefined, now)).toMatchObject({ dayLow: null, dayHigh: null });
  });

  it('are the live ones while the market moves', () => {
    const live = { ...closed, dayLow: 14.7, dayHigh: 15.1 };
    expect(build('VIX', live, day({ high: 15.69, low: 14.69 }), undefined, now)).toMatchObject({ dayLow: 14.7, dayHigh: 15.1 });
  });
});

describe('days without trading are not missing data', () => {
  it('measures the Monday after Christmas against the early close on the 24th', () => {
    const item = build('SPX',
      chart({ price: 101, time: sec('2026-12-28T15:00:00Z'), previousClose: 100 }, [['2026-12-28T14:30:00Z', 100.5]]),
      chart({}, [['2026-12-23T14:30:00Z', 98], ['2026-12-24T14:30:00Z', 100], ['2026-12-25T14:30:00Z', null]]),
      undefined, new Date('2026-12-28T15:00:00Z'));
    expect(item.series['1D']).toMatchObject({ basePrice: 100, baseDate: '2026-12-24' });
  });

  it('knows an early close, a holiday and a weekend are shut', () => {
    const spx = boardInstrumentByKey('SPX');
    expect(sessionStateAt(spx, new Date('2026-12-24T17:59:00Z'), null)).toBe('open');
    expect(sessionStateAt(spx, new Date('2026-12-24T18:01:00Z'), null)).toBe('closed');
    expect(sessionStateAt(spx, new Date('2026-12-25T16:00:00Z'), null)).toBe('closed');
    expect(sessionStateAt(spx, new Date('2026-12-26T16:00:00Z'), null)).toBe('closed');
    const period = { start: sec('2026-12-25T13:20:00Z'), end: sec('2026-12-25T20:00:00Z') };
    expect(sessionStateAt(boardInstrumentByKey('US10Y'), new Date('2026-12-25T16:00:00Z'), period)).toBe('closed');
    expect(sessionStateAt(boardInstrumentByKey('DXY'), new Date('2026-12-26T16:00:00Z'), null)).toBe('closed');
  });

  it('keeps Bitcoin open on Christmas and compares it with Christmas Eve', () => {
    const item = build('BTC',
      chart({ price: 110, time: sec('2026-12-25T12:00:00Z'), timeZone: 'UTC' }, [['2026-12-25T00:00:00Z', 101]]),
      chart({ timeZone: 'UTC' }, [['2026-12-23T00:00:00Z', 90], ['2026-12-24T00:00:00Z', 100]]),
      undefined, new Date('2026-12-25T12:00:00Z'));
    expect(item.session).toBe('always');
    expect(item.series['1D']).toMatchObject({ basePrice: 100, baseDate: '2026-12-24' });
    expect(item.series['1D']!.changePercent).toBeCloseTo(10);
  });
});

describe('futures that change delivery month', () => {
  const live = chart({ price: 41.84, previousClose: 41.345, shortName: 'Silver Mar 27' }, [['2026-12-23T15:00:00Z', 41.5]]);
  const continuous = chart({}, [['2026-12-15T05:00:00Z', 40.5], ['2026-12-22T05:00:00Z', 40.977]]);
  const march = chart({}, [['2026-12-15T05:00:00Z', 41.7], ['2026-12-21T05:00:00Z', 41.6], ['2026-12-22T05:00:00Z', 41.345]]);

  it('uses the active contract, for the day and for the week', () => {
    const item = build('SILVER', live, continuous, march);
    expect(item.series['1D']).toMatchObject({ basePrice: 41.345, baseDate: '2026-12-22' });
    expect(item.series['1W']!.basePrice).toBe(41.7);
  });

  it('shows no percentage when the contract cannot be read', () => {
    const item = build('SILVER', live, continuous);
    expect(item.series['1D']).toBeNull();
    expect(item.series['1W']).toBeNull();
  });
});

describe('a holiday, when the provider repeats the price as its own previous close', () => {
  // Recorded on 2026-12-25, after the early close on the 24th.
  const christmas = new Date('2026-12-25T18:15:00Z');
  const silver = chart({
    price: 42.753, previousClose: 42.753, time: sec('2026-12-24T18:44:59Z'), shortName: 'Silver Mar 27',
  }, [['2026-12-24T14:30:00Z', 42.55], ['2026-12-24T18:00:00Z', 42.685]]);
  const continuous = chart({}, [['2026-12-23T05:00:00Z', 41.461], ['2026-12-24T14:30:00Z', 42.424]]);
  const march = chart({}, [['2026-12-23T05:00:00Z', 41.807], ['2026-12-24T14:30:00Z', 42.753]]);

  it('measures the day from the dated close before it', () => {
    const vix = build('VIX',
      chart({ price: 14.82, previousClose: 14.82, time: sec('2026-12-24T18:15:00Z'), timeZone: 'America/Chicago' },
        [['2026-12-24T08:15:00Z', 15.69]]),
      chart({ timeZone: 'America/Chicago' }, [['2026-12-23T08:00:00Z', 15.68], ['2026-12-24T08:00:00Z', 14.82]]),
      undefined, christmas);
    expect(vix.series['1D']).toMatchObject({ basePrice: 15.68, baseDate: '2026-12-23' });
    expect(vix.series['1D']!.points).toHaveLength(2);
  });

  it('takes a future from its own contract, and from nothing else', () => {
    expect(build('SILVER', silver, continuous, march, christmas).series['1D'])
      .toMatchObject({ basePrice: 41.807, baseDate: '2026-12-23' });
    expect(build('SILVER', silver, continuous, undefined, christmas).series['1D']).toBeNull();
  });

  it('does not print 0.00% when nothing else can say what the close was', () => {
    const live = chart({ price: 100, previousClose: 100 });
    expect(build('NDX', live, null).series['1D']).toBeNull();
  });
});

describe('small honesties', () => {
  it('reports the delay while trading, and none for an old or closed price', () => {
    const at = (iso: string) => build('NDX', { ...NDX_LIVE, time: sec(iso) }, NDX_DAILY).delayMinutes;
    expect(at('2026-12-23T19:20:00Z')).toBe(15);
    expect(at('2026-12-23T16:00:00Z')).toBeNull();
  });

  it('judges a currency by its last print of the day, not by a mid-day snapshot', () => {
    const live = chart({ price: 34.05, previousClose: 34.04, timeZone: 'Europe/London' }, [['2026-12-23T10:00:00Z', 34.02]]);
    expect(build('USDTHB', live, null).series['1D']).toBeNull();
    const withDay = { ...live, rows: [{ time: sec('2026-12-22T23:55:00Z'), close: 34.04 }, ...live.rows] };
    expect(build('USDTHB', withDay, null).series['1D']).toMatchObject({ basePrice: 34.04, baseDate: '2026-12-22' });
  });

  it('thins a line without losing its ends', () => {
    const points = Array.from({ length: 400 }, (_, index): [number, number] => [index, index]);
    const thin = thinPoints(points, 32);
    expect(thin).toHaveLength(32);
    expect([thin[0], thin.at(-1)]).toEqual([points[0], points[399]]);
  });
});
