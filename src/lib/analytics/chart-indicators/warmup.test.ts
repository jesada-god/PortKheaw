import { describe, expect, it } from 'vitest';
import { CANDLE_INTERVALS } from '@/src/lib/market-data/candles/capabilities';
import type { CanonicalBar } from '../canonical-bars';
import { emaSeries } from './series';
import { fromFirstBar, warmupBounds, withWarmup } from './warmup';

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 26, 15) / 1_000;
const bar = (index: number): CanonicalBar => {
  const close = 100 + Math.sin(index / 9) * 10;
  return { time: NOW + (index - 700) * DAY, open: close, high: close + 1, low: close - 1, close, volume: 1, partial: false };
};
const all = Array.from({ length: 700 }, (_, index) => bar(index));

describe('indicator warm-up', () => {
  it('gives EMA 200 a value on the first displayed candle and every one after it', () => {
    const shown = all.slice(600);
    expect(emaSeries(shown, 200).status).toBe('unavailable');
    const series = emaSeries(withWarmup(all.slice(0, 620), shown), 200);
    if (series.status !== 'available') throw new Error('expected available');
    const points = fromFirstBar(series.points, shown);
    expect(points.map((point) => point.time)).toEqual(shown.map((item) => item.time));
    // The overlap is dropped, so the values are those of the unbroken history.
    const whole = emaSeries(all, 200);
    if (whole.status !== 'available') throw new Error('expected available');
    expect(points).toEqual(whole.points.slice(-100));
  });

  it('changes nothing without older bars', () => {
    expect(withWarmup([], all)).toBe(all);
    expect(withWarmup(all, [])).toEqual([]);
  });

  it('asks for one valid period per interval that reaches past the first candle', () => {
    for (const interval of CANDLE_INTERVALS) {
      const first = NOW - 5 * DAY;
      const bounds = warmupBounds(interval, first, NOW)!;
      expect(bounds.period1, interval).toBeGreaterThan(0);
      expect(bounds.period1, interval).toBeLessThan(first);
      expect(bounds.period2, interval).toBeGreaterThan(first);
    }
  });

  it('keeps one-minute requests within the seven days the source answers', () => {
    const { period1, period2 } = warmupBounds('1m', NOW - 5 * DAY, NOW)!;
    expect(period2 - period1).toBeLessThanOrEqual(7 * DAY);
  });

  it('never asks for bars older than the source keeps', () => {
    expect(warmupBounds('30m', NOW - 31 * DAY, NOW)!.period1).toBeGreaterThan(NOW - 60 * DAY);
    expect(warmupBounds('4h', NOW - 365 * DAY, NOW)!.period1).toBeGreaterThan(NOW - 730 * DAY);
    expect(warmupBounds('15m', NOW - 70 * DAY, NOW)).toBeNull();
  });

  it('asks for the same period while a rolling first candle moves within a day', () => {
    expect(warmupBounds('5m', NOW + 300, NOW)).toEqual(warmupBounds('5m', NOW, NOW));
  });
});
