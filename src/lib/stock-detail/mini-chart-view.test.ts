import { describe, expect, it } from 'vitest';
import { endAtPrice } from './mini-chart-view';

const points = [
  { date: '2026-12-16', close: 100 },
  { date: '2026-12-17', close: 104 },
  { date: '2026-12-18', close: 103 },
  { date: '2026-12-21', close: 101 },
  { date: '2026-12-22', close: 106 },
];

describe('the small three-month line', () => {
  it('ends at the price in the header and measures from the first close', () => {
    const line = endAtPrice(points, 110, '2026-12-23')!;
    expect(line.points).toHaveLength(6);
    expect(line.points.at(-1)).toEqual({ date: '2026-12-23', close: 110 });
    expect(line.changePercent).toBeCloseTo(10, 6);
  });

  it('replaces a close of the same day instead of drawing the day twice', () => {
    const line = endAtPrice(points, 110, '2026-12-22')!;
    expect(line.points).toHaveLength(5);
    expect(line.points.at(-1)!.close).toBe(110);
  });

  it('draws finished closes alone when there is no price', () => {
    expect(endAtPrice(points, null, null)!.points).toEqual(points);
  });

  it('draws nothing without data, or for a stock listed a few days ago', () => {
    expect(endAtPrice(null, 110, '2026-12-23')).toBeNull();
    expect(endAtPrice(points.slice(0, 2), 110, '2026-12-23')).toBeNull();
  });
});
