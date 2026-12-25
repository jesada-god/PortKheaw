import { describe, expect, it } from 'vitest';
import { VALUATION_CONFIG as C } from './config';
import {
  adjustWeights, betaOf, cagr, dcfPerShare, effectiveTaxRate, freeCashFlowToFirm, fullGrowthYears, growthPath, impliedGrowth,
  median, normalizeWeights, residualIncomePerShare, returnOnCapital, terminalGrowth, weightedCostOfCapital,
} from './models';

const flat = { revenue: 1000, margin: 0.1, growth: 0, flatYears: 0, terminal: 0, wacc: 0.1, cash: 50, debt: 150, shares: 10 };

describe('free cash flow to the firm', () => {
  const full = { operatingCashFlow: 200, interest: 20, taxRate: 0.25, capex: 60, sbc: 15 };
  it('adds interest back after tax and takes capex and share pay off', () => {
    expect(freeCashFlowToFirm(full)).toBe(200 + 15 - 60 - 15);
  });
  it.each(['operatingCashFlow', 'interest', 'capex', 'sbc'] as const)('has no answer without %s', (key) => {
    expect(freeCashFlowToFirm({ ...full, [key]: null })).toBeNull();
  });
  it('uses the statutory rate for a loss, and never a tax rate outside 0–35%', () => {
    expect(effectiveTaxRate(-5, -100)).toBe(0.21);
    expect(effectiveTaxRate(null, 100)).toBe(0.21);
    expect(effectiveTaxRate(60, 100)).toBe(0.35);
    expect(effectiveTaxRate(-10, 100)).toBe(0);
  });
});

describe('growth', () => {
  it('stays flat, then falls in a straight line to terminal in year ten', () => {
    const path = growthPath(0.2, 5, 0.03);
    expect(path.slice(0, 5)).toEqual([0.2, 0.2, 0.2, 0.2, 0.2]);
    expect(path[9]).toBeCloseTo(0.03, 12);
    expect(path[5]! - path[6]!).toBeCloseTo(path[8]! - path[9]!, 12);
  });
  it('starts fading in year one when returns are below the cost of capital', () => {
    expect(growthPath(0.13, 0, 0.03)[0]).toBeCloseTo(0.12, 12);
  });
  it('gives 5, 3 or 0 full years by ROIC minus WACC', () => {
    expect(fullGrowthYears(0.25, 0.1)).toBe(5);
    expect(fullGrowthYears(0.15, 0.1)).toBe(3);
    expect(fullGrowthYears(0.1, 0.1)).toBe(3);
    expect(fullGrowthYears(0.05, 0.1)).toBe(0);
    expect(fullGrowthYears(null, 0.1)).toBe(0);
  });
  it('has no yearly rate across a loss or a missing year', () => {
    expect(cagr(100, 133.1, 3)).toBeCloseTo(0.1, 10);
    expect(cagr(0, 100, 3)).toBeNull();
    expect(cagr(null, 100, 3)).toBeNull();
  });
  it('caps terminal growth at 3% and at the bond yield', () => {
    expect(terminalGrowth(0.045)).toBe(0.03);
    expect(terminalGrowth(0.012)).toBe(0.012);
  });
});

describe('cost of capital', () => {
  const input = { riskFree: 0.04, beta: 1, marketCap: 800, debt: 200, interest: 12, taxRate: 0.25 };
  it('weighs equity at CAPM and debt at its own rate after tax', () => {
    expect(weightedCostOfCapital(input)).toBeCloseTo(0.8 * 0.09 + 0.2 * 0.06 * 0.75, 12);
  });
  it('stays four points above terminal growth', () => {
    expect(weightedCostOfCapital({ ...input, beta: 0.7, debt: 5000, interest: 100 })).toBeCloseTo(0.07, 12);
  });
  it('reads beta from monthly returns and limits it', () => {
    const market = new Map(Array.from({ length: 60 }, (_, index) => [`m${index}`, index % 2 ? 0.02 : -0.01]));
    const times = (factor: number) => new Map([...market].map(([key, value]) => [key, value * factor]));
    expect(betaOf(times(1.2), market)).toBeCloseTo(1.2, 10);
    expect(betaOf(times(3), market)).toBe(1.8);
    expect(betaOf(times(0.1), market)).toBe(0.7);
    expect(betaOf(new Map([...market].slice(0, C.beta.minMonths - 1)), market)).toBeNull();
  });
  it('treats a business that needs no capital as a very high return, and unknowns as unknown', () => {
    expect(returnOnCapital({ operatingIncome: 100, taxRate: 0.2, equity: 300, debt: 200, cash: 100 })).toBeCloseTo(0.2, 12);
    expect(returnOnCapital({ operatingIncome: 100, taxRate: 0.2, equity: 10, debt: 20, cash: 100 })).toBe(Number.POSITIVE_INFINITY);
    expect(returnOnCapital({ operatingIncome: 100, taxRate: 0.2, equity: null, debt: 20, cash: 100 })).toBeNull();
  });
});

describe('discounted cash flow', () => {
  it('equals a perpetuity when nothing grows', () => {
    // 100 a year forever at 10% is 1,000, plus cash, minus debt, over ten shares.
    expect(dcfPerShare(flat)).toBeCloseTo(90, 8);
  });
  it('matches a sum worked out year by year', () => {
    const input = { ...flat, growth: 0.1, flatYears: 3, terminal: 0.03 };
    let revenue = 1000; let sum = 0; let flow = 0;
    const rates = [0.1, 0.1, 0.1, 0.09, 0.08, 0.07, 0.06, 0.05, 0.04, 0.03];
    rates.forEach((rate, index) => { revenue *= 1 + rate; flow = revenue * 0.1; sum += flow / 1.1 ** (index + 1); });
    sum += flow * 1.03 / 0.07 / 1.1 ** 10;
    expect(dcfPerShare(input)).toBeCloseTo((sum - 100) / 10, 8);
  });
  it('gives no value for negative cash flow or when debt exceeds the business', () => {
    expect(dcfPerShare({ ...flat, margin: -0.05 })).toBeNull();
    expect(dcfPerShare({ ...flat, debt: 5000 })).toBeNull();
    expect(dcfPerShare({ ...flat, shares: 0 })).toBeNull();
  });
  it('lets a loss-making business grow into its industry margin', () => {
    expect(dcfPerShare({ ...flat, margin: -0.1, matureMargin: 0.15, growth: 0.25, flatYears: 3 })).toBeGreaterThan(0);
  });
});

describe('reverse DCF', () => {
  it('finds the growth that was put in', () => {
    const { growth: _growth, ...rest } = { ...flat, flatYears: 5, terminal: 0.03 };
    for (const growth of [-0.05, 0.04, 0.18]) {
      expect(impliedGrowth(rest, dcfPerShare({ ...rest, growth })!)).toBeCloseTo(growth, 3);
    }
  });
  it('has no answer outside the searched range', () => {
    const { growth: _growth, ...rest } = flat;
    expect(impliedGrowth(rest, 1e9)).toBeNull();
    expect(impliedGrowth(rest, 0.0001)).toBeNull();
  });
});

describe('residual income', () => {
  it('is book value when the return equals what is required', () => {
    expect(residualIncomePerShare({ bookPerShare: 50, roe: 0.1, payout: 0.4, costOfEquity: 0.1 })).toBeCloseTo(50, 10);
  });
  it('is above book for a higher return, below for a lower one', () => {
    expect(residualIncomePerShare({ bookPerShare: 50, roe: 0.16, payout: 0.4, costOfEquity: 0.1 })).toBeGreaterThan(50);
    expect(residualIncomePerShare({ bookPerShare: 50, roe: 0.04, payout: 0.4, costOfEquity: 0.1 })).toBeLessThan(50);
    expect(residualIncomePerShare({ bookPerShare: -1, roe: 0.1, payout: 0.4, costOfEquity: 0.1 })).toBeNull();
  });
});

describe('weights', () => {
  const base = new Map([['a', 0.5], ['b', 0.2], ['c', 0.3]]);
  const total = (weights: Map<string, number>) => [...weights.values()].reduce((sum, value) => sum + value, 0);
  it('spreads a missing method over the rest', () => {
    const left = normalizeWeights(new Map([['a', 0.5], ['c', 0.3]]));
    expect(left.get('a')).toBeCloseTo(0.625, 12);
    expect(total(left)).toBeCloseTo(1, 12);
  });
  it('moves weight to the method with the smaller past error', () => {
    const used = adjustWeights(base, new Map([['a', 0.4], ['b', 0.2], ['c', 0.3]]));
    expect(used.get('b')! / used.get('a')!).toBeCloseTo((0.2 * 1.5) / (0.5 * 0.75), 10);
    expect(total(used)).toBeCloseTo(1, 12);
  });
  it('never moves a method more than half or double before normalising', () => {
    const used = adjustWeights(base, new Map([['a', 100], ['b', 0.001], ['c', 1]]));
    expect(used.get('b')! / used.get('a')!).toBeCloseTo((0.2 * 2) / (0.5 * 0.5), 10);
  });
  it('keeps the starting weights when an error is missing', () => {
    expect(adjustWeights(base, new Map([['a', 0.3]]))).toEqual(base);
  });
  it('has a starting set that adds up for every kind of company', () => {
    for (const weights of Object.values(C.weights)) expect(Object.values(weights).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 12);
  });
});

it('takes the middle, or the mean of the middle two', () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
  expect(median([])).toBeNull();
});
