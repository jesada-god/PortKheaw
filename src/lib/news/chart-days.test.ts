import { describe, expect, it } from 'vitest';
import { normalizeCanonicalBars } from '@/src/lib/analytics/canonical-bars';
import { mentionsResults, newsTradingDay, pinNear, pinNews } from './chart-days';
import type { NewsArticle } from './types';

const article = (id: string, publishedAt: string, title = 'Company opens a plant', symbols = ['NVDA']): NewsArticle => ({
  id, title, source: 'Wire', publishedAt, url: null, imageUrl: null, symbols,
});
const bar = (iso: string, close = 100, range = 1) => ({
  time: Date.parse(iso) / 1_000, open: close, high: close + range, low: close - range, close, volume: 1,
});

describe('newsTradingDay', () => {
  it.each([
    ['before the open belongs to the same day', '2026-12-16T12:00:00Z', '2026-12-16'],
    ['during the session belongs to the same day', '2026-12-16T18:00:00Z', '2026-12-16'],
    ['one minute before the close is still that day', '2026-12-16T20:59:00Z', '2026-12-16'],
    ['at the close belongs to the next session', '2026-12-16T21:00:00Z', '2026-12-17'],
    ['Friday evening belongs to Monday', '2026-12-18T22:00:00Z', '2026-12-21'],
    ['a weekend story belongs to Monday', '2026-12-19T15:00:00Z', '2026-12-21'],
    ['a UTC date ahead of New York is read on New York’s clock', '2026-12-17T03:00:00Z', '2026-12-17'],
    ['after the 13:00 half-day close skips Christmas and the weekend', '2026-12-24T18:30:00Z', '2026-12-28'],
    ['before the half-day close is still Christmas Eve', '2026-12-24T17:59:00Z', '2026-12-24'],
    ['summer time moves the close to 20:00 UTC', '2026-07-15T20:00:00Z', '2026-07-16'],
  ])('%s', (_label, publishedAt, day) => {
    expect(newsTradingDay(publishedAt)).toBe(day);
  });

  it('gives no day to an unreadable date', () => {
    expect(newsTradingDay('soon')).toBeNull();
  });
});

describe('mentionsResults', () => {
  it.each([
    'Nvidia Q3 Revenue Tops Estimates By 4%', 'Micron Reports First-Quarter Results', 'Acme EPS Beats, Shares Rise',
  ])('reads a published result: %s', (title) => {
    expect(mentionsResults(article('a', '2026-12-16T12:00:00Z', title))).toBe(true);
  });
  it.each([
    'Micron Q1 Earnings Preview: What To Watch', 'Nvidia To Report Third-Quarter Results Wednesday', 'Nvidia opens a plant in Texas',
  ])('does not claim results from: %s', (title) => {
    expect(mentionsResults(article('a', '2026-12-16T12:00:00Z', title))).toBe(false);
  });
  it('ignores a round-up of many companies', () => {
    expect(mentionsResults(article('a', '2026-12-16T12:00:00Z', 'Q3 Results Roundup', ['NVDA', 'AMD', 'MU']))).toBe(false);
  });
});

describe('pinNews', () => {
  const daily = normalizeCanonicalBars(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'].map((day) => bar(`${day}T14:30:00Z`)));

  it('puts one pin on a day however many stories it has, newest first', () => {
    const pins = pinNews([
      article('early', '2026-12-16T13:00:00Z'), article('late', '2026-12-16T19:00:00Z'), article('evening-before', '2026-12-15T23:00:00Z'),
    ], daily, '1D');
    expect(pins).toHaveLength(1);
    expect(pins[0].time).toBe(daily[2].time);
    expect(pins[0].articles.map((item) => item.id)).toEqual(['late', 'early', 'evening-before']);
  });

  it('gives no pin to a story from before the range', () => {
    expect(pinNews([article('before-range', '2026-12-10T15:00:00Z')], daily, '1D')).toEqual([]);
  });

  it('keeps a story newer than the newest bar on that bar, and says it came out later', () => {
    const [pin, ...rest] = pinNews([
      article('that-day', '2026-12-18T15:00:00Z'), article('after-the-close', '2026-12-18T22:00:00Z', 'Company Reports Third-Quarter Results'),
    ], daily, '1D');
    expect(rest).toEqual([]);
    expect(pin).toMatchObject({ time: daily[4].time, laterCount: 1 });
    expect(pin.articles.map((item) => item.id)).toEqual(['after-the-close', 'that-day']);
    // The bar did not trade on results that were not out yet.
    expect(pin).toMatchObject({ hasResults: false, prominent: false });
  });

  it.each(['Week', 'Month'] as const)('still shows this week’s news when the last %s bar is a finished one', (interval) => {
    const finished = normalizeCanonicalBars(['2026-10-01', '2026-11-01'].map((day) => bar(`${day}T05:00:00Z`)));
    const pins = pinNews([article('a', '2026-12-23T15:00:00Z'), article('b', '2026-12-24T15:00:00Z')], finished, interval);
    expect(pins.map((pin) => [pin.time, pin.articles.length, pin.laterCount])).toEqual([[finished[1].time, 2, 2]]);
  });

  it('uses the week that contains the day on weekly bars', () => {
    const weekly = normalizeCanonicalBars(['2026-12-07', '2026-12-14'].map((day) => bar(`${day}T05:00:00Z`)));
    const pins = pinNews([article('a', '2026-12-16T15:00:00Z'), article('b', '2026-12-18T22:00:00Z')], weekly, 'Week');
    expect(pins.map((pin) => [pin.time, pin.articles.map((item) => item.id), pin.laterCount])).toEqual([[weekly[1].time, ['b', 'a'], 1]]);
  });

  it('uses the first bar of the day on intraday bars', () => {
    const intraday = normalizeCanonicalBars(['2026-12-15T20:55:00Z', '2026-12-16T14:30:00Z', '2026-12-16T14:35:00Z'].map((at) => bar(at)));
    expect(pinNews([article('a', '2026-12-16T18:00:00Z')], intraday, '5m').map((pin) => pin.time)).toEqual([intraday[1].time]);
  });

  it('stands out on a hard move or on news of results, and only then', () => {
    const start = Date.parse('2026-11-23T14:30:00Z');
    const days: string[] = [];
    for (let at = start; days.length < 18; at += 86_400_000) {
      const day = new Date(at).toISOString().slice(0, 10);
      if (![0, 6].includes(new Date(at).getUTCDay()) && day !== '2026-11-26') days.push(day);
    }
    // Quiet days with a true range of 2, then one that closes 3 away.
    const bars = normalizeCanonicalBars(days.map((day, index) => bar(`${day}T14:30:00Z`, index === 16 ? 103 : index === 17 ? 103.5 : 100)));
    const at = (index: number, title?: string) => article(`n${index}`, `${days[index]}T15:00:00Z`, title);
    const pins = pinNews([at(15), at(16), at(17)], bars, '1D');
    expect(pins.map((pin) => pin.prominent)).toEqual([false, true, false]);
    const [results] = pinNews([at(15, 'Company Reports Third-Quarter Results')], bars, '1D');
    expect(results).toMatchObject({ prominent: true, hasResults: true });
  });

  it('finds the pin a finger meant, and none when it was far away', () => {
    const pins = pinNews([article('a', '2026-12-14T15:00:00Z'), article('b', '2026-12-17T15:00:00Z')], daily, '1D');
    expect(pinNear(pins, daily, daily[2].time, 1)?.articles[0].id).toBe('b');
    expect(pinNear(pins, daily, daily[2].time, 0)).toBeNull();
    expect(pinNear(pins, daily, 1, 1)).toBeNull();
  });
});
