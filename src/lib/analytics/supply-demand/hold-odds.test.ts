import { describe, expect, it } from 'vitest';
import { zoneHoldOddsPct } from './hold-odds';

const odds = (width: number, atr = 1) => zoneHoldOddsPct({ low: 100, high: 100 + width }, atr);

describe('zoneHoldOddsPct', () => {
  it('rises with thickness, in steps of five', () => {
    expect([0.25, 0.5, 0.8, 1, 1.5].map((width) => odds(width))).toEqual([60, 65, 70, 75, 80]);
  });

  it('measures thickness in ATR, so price level and currency do not matter', () => {
    expect(odds(5, 10)).toBe(odds(0.5));
  });

  it('stays inside what the fit saw', () => {
    expect(odds(0.01)).toBe(odds(0.18));
    expect(odds(9)).toBe(odds(1.5));
  });

  it('says nothing when thickness cannot be measured', () => {
    expect([odds(0), odds(1, 0), odds(1, Number.NaN), odds(-1)]).toEqual([null, null, null, null]);
  });
});
