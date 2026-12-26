import { describe, expect, it } from 'vitest';
import { dcfPerShare } from './models';
import { scenariosOf } from './scenario';
import type { ValuationResult } from './types';

type Available = Extract<ValuationResult, { status: 'available' }>;
const base = { revenue: 2e10, cash: 1e9, debt: 2e9, shares: 1e9, wacc: 0.085, cashMargin: 0.18, fullGrowthYears: 5, terminalGrowth: 0.03, growthStart: 0.08 };
const dcf = dcfPerShare({ ...base, margin: base.cashMargin, growth: base.growthStart, flatYears: 5, terminal: 0.03 })!;
const result = (change: Partial<Available['assumptions']> = {}, more: Partial<Available> = {}): Available => ({
  status: 'available', modelVersion: 'test', date: '2026-12-24', price: 100, value: 100, tunedWeights: false, reasons: [],
  statement: { periodEnd: '2026-09-30', filedAt: null, form: null },
  methods: [{ id: 'dcf', value: dcf, weight: 0.5, baseWeight: 0.5 }, { id: 'own-pe', value: 120, weight: 0.5, baseWeight: 0.5 }],
  assumptions: { category: 'steady', riskFree: 0.05, beta: 1, costOfEquity: 0.1, growth3: null, growth5: null, netMargin: 0.2, normalEps: 5, ...base, ...change },
  ...more,
});

describe('trying other assumptions', () => {
  it('starts from the card\'s own figures', () => {
    const [cash, profit] = scenariosOf(result());
    if (cash?.id !== 'cash' || profit?.id !== 'profit') throw new Error('expected both');
    expect(cash.value(cash.growth.start, cash.margin.start)).toBeCloseTo(dcf, 6);
    expect(profit.value(profit.eps.start, profit.multiple.start)).toBeCloseTo(120, 6);
  });
  it('matches the card even where the dial shows a rounded start', () => {
    const [cash, profit] = scenariosOf(result({ cashMargin: 0.1777, growthStart: 0.0831, normalEps: 5.123 }));
    if (cash?.id !== 'cash' || profit?.id !== 'profit') throw new Error('expected both');
    expect(cash.value(cash.growth.start, cash.margin.start)).toBeCloseTo(dcfPerShare({ ...base, margin: 0.1777, growth: 0.0831, flatYears: 5, terminal: 0.03 })!, 8);
    expect(profit.value(profit.eps.start, profit.multiple.start)).toBeCloseTo(120, 8);
  });
  it('is worth more with more growth, margin or profit', () => {
    const [cash, profit] = scenariosOf(result());
    if (cash?.id !== 'cash' || profit?.id !== 'profit') throw new Error('expected both');
    expect(cash.value(0.2, 0.18)!).toBeGreaterThan(cash.value(0.08, 0.18)!);
    expect(cash.value(0.08, 0.3)!).toBeGreaterThan(cash.value(0.08, 0.18)!);
    expect(profit.value(6, 24)).toBe(144);
  });
  it('turns the margin a young company arrives at, not the one it has', () => {
    const [cash] = scenariosOf(result({ cashMargin: -0.2, matureMargin: 0.15 }));
    if (cash?.id !== 'cash') throw new Error('expected cash');
    expect(cash.margin.start).toBe(0.15);
    expect(cash.value(0.3, 0.25)!).toBeGreaterThan(cash.value(0.3, 0.15) ?? 0);
  });
  it('keeps every start and preset on the dial', () => {
    for (const eps of [0.03, 0.4, 5, 110, 4200]) {
      const profit = scenariosOf(result({ normalEps: eps }, { nextYearEps: eps * 2 })).find((item) => item.id === 'profit');
      if (profit?.id !== 'profit') throw new Error('expected profit');
      expect(profit.analysts!).toBeLessThanOrEqual(profit.eps.max);
      expect(profit.eps.start / eps).toBeCloseTo(1, 1);
      expect(profit.eps.min).toBeGreaterThan(0);
      expect((profit.eps.max - profit.eps.min) / profit.eps.step).toBeLessThan(2500);
    }
  });
  it('offers nothing where there is neither cash flow nor profit to turn', () => {
    expect(scenariosOf(result({ normalEps: -1 }, { methods: [] }))).toEqual([]);
  });
});
