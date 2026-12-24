import { describe, expect, it } from 'vitest';
import { positionCost, resultAt } from './cost-line';

const lot = (occurredAt: string, remainingQuantity: number, unitCost: number) => ({ occurredAt, remainingQuantity, unitCost });
/** A 10-for-1 on 10 June. Closes are split-adjusted, as the chart's are. */
const split = { at: '2026-06-10T13:30:00.000Z', ratio: 10 };
const closes = [{ date: '2026-05-01', close: 90 }, { date: '2026-06-09', close: 120 }, { date: '2026-06-10', close: 121 }, { date: '2026-07-01', close: 125 }];
const cost = (overrides: Partial<Parameters<typeof positionCost>[0]>) => positionCost({ lots: [], splits: [], recordedSplits: [], closes, ...overrides });

describe('positionCost', () => {
  it('weights the average by the shares still held', () => {
    expect(cost({ lots: [lot('2026-07-01', 1, 100), lot('2026-07-02', 3, 140)] }))
      .toEqual({ quantity: 4, averageCost: 130, splitApplied: false });
  });

  it('is nothing without shares', () => {
    expect(cost({})).toBeNull();
    expect(cost({ lots: [lot('2026-07-01', 0, 100)] })).toBeNull();
  });

  it('leaves lots alone when the ledger already recorded the split', () => {
    const recorded = { at: '2026-06-12T00:00:00.000Z', ratio: 10 };
    expect(cost({ lots: [lot('2026-05-01', 10, 90)], splits: [split], recordedSplits: [recorded] }))
      .toEqual({ quantity: 10, averageCost: 90, splitApplied: false });
  });

  it('converts a lot still in old shares, keeping the money paid', () => {
    // One share at $900 before the split is ten at $90 on this chart.
    expect(cost({ lots: [lot('2026-05-01', 1, 900)], splits: [split] })).toEqual({ quantity: 10, averageCost: 90, splitApplied: true });
  });

  it('does not divide again a lot typed in already adjusted', () => {
    expect(cost({ lots: [lot('2026-05-01', 10, 91)], splits: [split] })).toEqual({ quantity: 10, averageCost: 91, splitApplied: false });
  });

  it('does not touch a lot bought after the split', () => {
    expect(cost({ lots: [lot('2026-07-01', 2, 125)], splits: [split] })).toEqual({ quantity: 2, averageCost: 125, splitApplied: false });
  });

  it('handles a mix of lots across one split, and a reverse split', () => {
    const mixed = cost({ lots: [lot('2026-05-01', 1, 900), lot('2026-07-01', 10, 125)], splits: [split] })!;
    expect(mixed.quantity).toBe(20);
    expect(mixed.averageCost).toBeCloseTo((900 + 1_250) / 20, 10);
    const reverse = cost({ lots: [lot('2026-05-01', 100, 9)], splits: [{ ...split, ratio: 0.1 }] })!;
    expect(reverse.quantity).toBeCloseTo(10, 10);
    expect(reverse.averageCost).toBeCloseTo(90, 10);
  });

  it('refuses to guess when the purchase price fits neither reading', () => {
    expect(cost({ lots: [lot('2026-05-01', 1, 300)], splits: [split] })).toBeNull();
    // No close that day, so nothing to compare with.
    expect(cost({ lots: [lot('2020-01-02', 1, 900)], splits: [split] })).toBeNull();
    // A 5-for-4 is smaller than an ordinary day's distance from the close.
    expect(cost({ lots: [lot('2026-05-01', 1, 100)], splits: [{ ...split, ratio: 1.25 }] })).toBeNull();
  });
});

describe('resultAt', () => {
  it('measures against what was paid', () => {
    expect(resultAt(140.81, { quantity: 10, averageCost: 120 })).toEqual({ amount: expect.closeTo(208.1, 8), percent: expect.closeTo(17.3417, 3) });
    expect(resultAt(90, { quantity: 2, averageCost: 100 })).toEqual({ amount: -20, percent: -10 });
    expect(resultAt(90, { quantity: 2, averageCost: 0 }).percent).toBeNull();
  });
});
