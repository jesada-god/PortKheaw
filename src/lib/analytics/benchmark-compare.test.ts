import { describe, expect, it } from 'vitest';
import { normalizeCanonicalBars } from './canonical-bars';
import { compareWithBenchmark } from './benchmark-compare';
import { chartSummary } from './chart-summary';

const DAY = 86_400;
const START = Date.parse('2026-01-05T14:30:00Z') / 1_000;
const barsOf = (closes: readonly number[]) => normalizeCanonicalBars(closes.map((close, index) => ({
  time: START + index * DAY, open: close, high: close + 1, low: close - 1, close, volume: 1,
})));

describe('compareWithBenchmark', () => {
  const stock = barsOf([100, 110, 120, 90]);
  const spy = [400, 404, 408, 420].map((close, index) => ({ time: START + index * DAY, close }));

  it('starts both at the first bar in view', () => {
    const all = compareWithBenchmark(stock, spy, '1D', null)!;
    expect(all.stockPct).toBeCloseTo(-10, 10);
    expect(all.benchmarkPct).toBeCloseTo(5, 10);
    // On the stock's scale the line begins on the stock and ends 5% above that.
    expect(all.points[0].value).toBeCloseTo(100, 10);
    expect(all.points[3].value).toBeCloseTo(105, 10);

    const zoomed = compareWithBenchmark(stock, spy, '1D', { from: 0.4, to: 2.6 })!;
    expect(zoomed.from).toBe(stock[1].time);
    expect(zoomed.stockPct).toBeCloseTo((120 / 110 - 1) * 100, 10);
    expect(zoomed.points[1].value).toBeCloseTo(110, 10);
  });

  it('matches days, not exact stamps, and never fills a missing one', () => {
    const shifted = [spy[0], spy[1], spy[3]].map((item) => ({ ...item, time: item.time - 3_600 }));
    expect(compareWithBenchmark(stock, shifted, '1D', null)!.points.map((point) => point.time)).toEqual([stock[0].time, stock[1].time, stock[3].time]);
  });

  it('is nothing without two shared bars', () => {
    expect(compareWithBenchmark(stock, [], '1D', null)).toBeNull();
    expect(compareWithBenchmark(stock, spy.slice(0, 1), '1D', null)).toBeNull();
    expect(compareWithBenchmark(stock, spy, '5m', { from: 10, to: 20 })).toBeNull();
  });
});

describe('chartSummary', () => {
  it('states the side and distance of each average it has bars for', () => {
    const flat = barsOf(Array.from({ length: 60 }, () => 100));
    expect(chartSummary(flat, 87)).toBe('ต่ำกว่า EMA 20 อยู่ 13% · ต่ำกว่า EMA 50 อยู่ 13%');
    expect(chartSummary(flat, 104.25)).toBe('สูงกว่า EMA 20 อยู่ 4.3% · สูงกว่า EMA 50 อยู่ 4.3%');
    expect(chartSummary(flat, 100.2)).toBe('ใกล้ EMA 20 · ใกล้ EMA 50');
  });

  it('says nothing without a price or enough bars', () => {
    expect(chartSummary(barsOf([100, 101]), 100)).toBeNull();
    expect(chartSummary(barsOf(Array.from({ length: 60 }, () => 100)), null)).toBeNull();
  });
});
