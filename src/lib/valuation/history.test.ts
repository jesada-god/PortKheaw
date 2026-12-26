import { describe, expect, it, vi } from 'vitest';
import calibration from './calibration.json';
import { MODEL_VERSION } from './config';
import file from './history.json';
import { historyOf, premiumsOf } from './history';

vi.mock('server-only', () => ({}));

describe('a stock\'s past', () => {
  it('is written with the model that is published', () => {
    expect(calibration.modelVersion).toBe(MODEL_VERSION);
    expect(Object.keys(file.companies).length).toBeGreaterThan(800);
    expect(Object.values(file.companies).every((company) => company.points.length === file.dates.length)).toBe(true);
  });
  it('puts the price and its range on the same day', () => {
    const history = historyOf('NVDA')!;
    const last = history.points.at(-1)!;
    expect(last.date).toBe(file.dates.at(-1));
    expect(last.low!).toBeLessThan(last.high!);
    expect(history.below + history.inside + history.above).toBeGreaterThan(30);
  });
  it('follows a later split', () => {
    const [before, after] = [historyOf('NVDA')!.points.at(-1)!, historyOf('NVDA', 10)!.points.at(-1)!];
    expect(after.price).toBeCloseTo(before.price / 10, 8);
    expect(after.high!).toBeCloseTo(before.high! / 10, 8);
  });
  it('goes on with the quarters recorded since, and never doubles one', () => {
    const later = historyOf('NVDA', 1, [{ date: file.dates.at(-1)!, price: 1 }, { date: '2099-03-31', price: 300, low: 200, high: 400 }])!;
    expect(later.points).toHaveLength(historyOf('NVDA')!.points.length + 1);
    expect(later.points.at(-1)).toEqual({ date: '2099-03-31', price: 300, low: 200, high: 400 });
  });
  it('knows each share\'s usual gap to the market', () => {
    expect(premiumsOf('NVDA').length).toBeGreaterThanOrEqual(12);
    expect(premiumsOf('toString')).toEqual([]);
  });
  it('has nothing for a stock it never saw', () => {
    expect(historyOf('NOPE')).toBeNull();
    expect(historyOf('toString')).toBeNull();
  });
});
