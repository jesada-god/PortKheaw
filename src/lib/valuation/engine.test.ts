import { describe, expect, it } from 'vitest';
import { isoShift } from '@/src/lib/financials/companyfacts';
import { VALUATION_CONFIG as C, type MethodId } from './config';
import {
  blendMethods, settle, classify, commonEquity, normalRatio, ownMultiple, ownYearlyMultiple, peerMedian, peerPoint, revenueGrowth, valueCompany, valueFromFigures, weightsFor, yearlySwing,
  type Calibration, type CompanyInput, type MonthlyClose, type PeerPoint,
} from './engine';
import { earningsPoint, knownBefore, readCompanyFacts, type FiscalYear } from './facts';
import { companyFacts, yearsOf, type YearShape } from './fixtures';

const DATE = '2025-06-30';
const NONE: Calibration = { useTuned: false, errors: {} };
const monthEnds = Array.from({ length: 72 }, (_, index) => new Date(Date.UTC(2019, 7 + index, 0)).toISOString().slice(0, 10)).filter((date) => date <= DATE);
/** A price that wobbles around a trend, so beta is defined. */
const closes = (last: number, swing = 0.02): MonthlyClose[] => monthEnds.map((date, index) => ({
  date, close: last * (index === monthEnds.length - 1 ? 1 : 1 + (index % 2 ? swing : -swing)),
}));
const market = closes(500);

function company(years: YearShape[], change: Partial<CompanyInput> = {}, balance = {}): CompanyInput {
  const read = readCompanyFacts(companyFacts(years, { balance }), []);
  if (read.status !== 'ok') throw new Error(read.status);
  const timeline = read.timeline.filter((item) => item.filedAt < DATE);
  return {
    symbol: 'TEST', cik: '1', sic: '3999', fundamentals: knownBefore(timeline, DATE)!, earnings: timeline.map(earningsPoint),
    closes: closes(20), price: 20, date: DATE, ...change,
  };
}
const peers = (change: Partial<PeerPoint> = {}, count = 6): PeerPoint[] => Array.from({ length: count }, (_, index) => ({
  symbol: `P${index}`, cik: String(100 + index), sic: '3999', pe: 14 + index, evSales: 2, pAffo: 15, ps: 2, pb: 3, margin: 0.12, ...change,
}));
const value = (input: CompanyInput, group = peers(), calibration = NONE) => valueCompany(input, { peers: group, market, riskFree: 0.04, calibration });

describe('what kind of company', () => {
  const kind = (years: YearShape[], sic = '3999') => classify(sic, company(years).fundamentals);
  it('separates steady, fast and loss-making growth', () => {
    expect(kind(yearsOf(2018, 7, 0.05))).toBe('steady');
    expect(kind(yearsOf(2018, 7, 0.2))).toBe('fast-growth');
    expect(kind(yearsOf(2018, 7, 0.2, { netIncome: -0.1 }))).toBe('unprofitable-growth');
  });
  it('puts cyclical before fast growth, by industry or by repeated falls in revenue', () => {
    expect(kind(yearsOf(2018, 7, 0.2), '1311')).toBe('cyclical');
    const swings = yearsOf(2016, 9, 0.2);
    for (const index of [2, 4]) swings[index]!.values.revenue = swings[index - 1]!.values.revenue! * 0.7;
    expect(kind(swings)).toBe('cyclical');
  });
  it('knows financials and property trusts by industry', () => {
    expect(kind(yearsOf(2018, 7, 0.05), '6021')).toBe('financial');
    expect(kind(yearsOf(2018, 7, 0.05), '6798')).toBe('reit');
  });
});

describe('normal margin and growth', () => {
  const year = (end: number, margin: number | null, revenue = 100) => ({ end: `${end}-12-31`, revenue, netIncome: margin }) as FiscalYear;
  const read = (item: FiscalYear) => item.netIncome;
  it('is the middle of three years, skipping one that was not reported', () => {
    const years = [year(2020, 5), year(2021, 9), year(2022, 1), year(2023, null), year(2024, 3)];
    expect(normalRatio(years, read, false)).toBe(3);
  });
  it('does not reach further back than the limit, nor settle for one year', () => {
    expect(normalRatio([year(2010, 5), year(2011, 5), year(2024, 3)], read, false)).toBeNull();
  });
  it('needs seven years for a cyclical', () => {
    const years = Array.from({ length: 9 }, (_, index) => year(2016 + index, index));
    expect(normalRatio(years, read, true)).toBe(4);
    expect(normalRatio(years.slice(3), read, true)).toBeNull();
  });
  it('takes the middle of 3- and 5-year growth, inside -5% to 25%', () => {
    expect(revenueGrowth(company(yearsOf(2018, 7, 0.1)).fundamentals.years).start).toBeCloseTo(0.1, 8);
    expect(revenueGrowth(company(yearsOf(2018, 7, 0.6)).fundamentals.years).start).toBe(0.25);
    expect(revenueGrowth(company(yearsOf(2018, 7, -0.2)).fundamentals.years).start).toBe(-0.05);
  });
});

describe('multiples', () => {
  it('prices each month on the earnings known then, and ignores losses and extremes', () => {
    const earnings = [{ filedAt: '2019-01-01', periodEnd: '2019-12-31', eps: 1, affoPerShare: null }];
    const input = { closes: closes(20, 0), earnings: monthEnds.map((date, index) => ({ ...earnings[0]!, filedAt: isoShift(date, -20), periodEnd: isoShift(date, -50), eps: [2, -1, 0.01][index % 3]! })), date: DATE };
    expect(ownMultiple({ ...input, closes: closes(20, 0) }, 'eps', { ...C.pe, minMonths: 15 })).toBeCloseTo(10, 6);
    expect(ownMultiple(input, 'eps', C.pe)).toBeNull();
  });
  it('leaves the company itself out and widens the group until five match', () => {
    const near = peers({ pe: 10 }, 4);
    const wider = peers({ pe: 30, sic: '3990' }, 3).map((peer, index) => ({ ...peer, cik: `x${index}` }));
    const self = { ...near[0]!, cik: '1', pe: 99 };
    const found = peerMedian([self, ...near, ...wider], { cik: '1', sic: '3999' }, (peer) => peer.pe);
    expect(found).toMatchObject({ value: 10, count: 7, sic: '399' });
    expect(peerMedian(near, { cik: '1', sic: '3999' }, (peer) => peer.pe)).toBeNull();
  });
  it('counts two share classes of one company once', () => {
    const twins = peers({ cik: '200' }, 6);
    expect(peerMedian(twins, { cik: '1', sic: '3999' }, (peer) => peer.pe)).toBeNull();
  });
  it('has no P/E for a loss', () => {
    expect(peerPoint(company(yearsOf(2018, 7, 0.05, { netIncome: -0.1 }))).pe).toBeNull();
  });
});

describe('the published value', () => {
  const steady = company(yearsOf(2018, 7, 0.05));
  it('blends three methods with weights that add up to one', () => {
    const result = value(steady, peers());
    if (result.status !== 'available') throw new Error(result.reason);
    expect(result.methods.map((method) => method.id).sort()).toEqual(['dcf', 'own-pe', 'sector-pe']);
    expect(result.methods.reduce((sum, method) => sum + method.weight, 0)).toBeCloseTo(1, 12);
    const values = result.methods.map((method) => method.value);
    expect(result.value).toBeGreaterThan(Math.min(...values));
    expect(result.value).toBeLessThan(Math.max(...values));
    expect(result.reasons.length).toBeLessThanOrEqual(4);
    expect(result.assumptions.normalEps).toBeCloseTo((1000 * 1.05 ** 6 * 0.1) / 100, 6);
  });
  it('drops a method it cannot work out and spreads the weight', () => {
    const result = value(steady, []);
    if (result.status !== 'available') throw new Error(result.reason);
    expect(result.methods.map((method) => [method.id, method.weight])).toEqual(expect.arrayContaining([['dcf', 0.5], ['own-pe', 0.5]]));
  });
  const available = (result: ReturnType<typeof value>) => {
    if (result.status !== 'available') throw new Error(result.reason);
    return result;
  };
  it('is not called rough when the usual methods agree', () => {
    expect(available(value(steady)).rough).toEqual([]);
  });
  it('brings in sales when only one usual method works, at a lower weight', () => {
    const payload = company(yearsOf(2018, 7, 0.05));
    payload.fundamentals = { ...payload.fundamentals, balance: { ...payload.fundamentals.balance, debt: null } };
    const result = available(value(payload, []));
    expect(result.methods.map((method) => method.id)).toEqual(['own-pe', 'own-ps']);
    expect(result.rough).not.toContain('far');
    expect(result.methods[0]!.weight).toBeGreaterThan(result.methods[1]!.weight);
    expect(result.rough).toContain('stand-in');
  });
  it('does not average methods that are more than twice apart, and says so', () => {
    const result = available(value(steady, peers({ pe: 90 })));
    expect(result.rough).toEqual(['wide']);
    expect(result.value).toBeLessThan(Math.max(...result.methods.map((method) => method.value)));
  });
  it('values a business that loses money on its sales', () => {
    const result = available(value(company(yearsOf(2018, 7, 0.02, { netIncome: -0.1, cfo: -0.05 }))));
    expect(result.methods.map((method) => method.id).sort()).toEqual(['own-ps', 'sector-ev-sales']);
    expect(result.rough).toContain('stand-in');
  });
  it('falls back to book value when there are no sales, and gives up without either', () => {
    const lab = company(yearsOf(2018, 7, 0.02, { netIncome: -0.1, cfo: -0.05 }));
    lab.fundamentals = { ...lab.fundamentals, ttm: { ...lab.fundamentals.ttm, revenue: null } };
    expect(available(value(lab)).methods.map((method) => method.id)).toContain('sector-pb');
    lab.fundamentals = { ...lab.fundamentals, balance: { ...lab.fundamentals.balance, equity: -5 } };
    expect(value(lab)).toMatchObject({ status: 'unavailable', reason: 'losses' });
  });
  it('uses late accounts and says so, but not very old ones', () => {
    expect(available(value({ ...steady, date: '2025-12-31' })).rough).toContain('old-statements');
    expect(value({ ...steady, date: '2026-12-31' })).toMatchObject({ status: 'unavailable', reason: 'old-statements' });
  });
  it('values fast growth without profit on sales and a grown-up margin', () => {
    const young = company(yearsOf(2018, 7, 0.22, { netIncome: -0.05, cfo: 0.02, capex: 0.03, operatingIncome: -0.05 }), {}, { CashAndCashEquivalentsAtCarryingValue: 900 });
    const result = value(young, peers({ evSales: 1 }));
    expect(result.methods.map((method) => method.id).sort()).toEqual(['dcf', 'sector-ev-sales']);
    if (result.status === 'available') expect(result.assumptions.matureMargin).toBe(0.12);
  });
  it('values a bank on its book and never on cash flow', () => {
    const bank = company(yearsOf(2018, 7, 0.05), { sic: '6021' });
    bank.fundamentals.years.forEach((year) => { year.dividends = 40; });
    const result = value(bank, peers({ sic: '6021' }));
    expect(result.methods.map((method) => method.id).sort()).toEqual(['own-pe', 'residual-income', 'sector-pe']);
  });
});

describe('stand-ins', () => {
  it('averages methods that agree, and goes by the share\'s own past when they do not', () => {
    const method = (id: MethodId, amount: number, weight: number) => ({ id, value: amount, weight });
    expect(blendMethods([method('dcf', 12, 0.5), method('own-pe', 18, 0.5)], 15)).toEqual({ value: 15, wide: false });
    const apart = [method('dcf', 10, 0.3), method('own-pe', 100, 0.3), method('sector-pe', 20, 0.4)];
    expect(blendMethods(apart, 70)).toEqual({ value: expect.closeTo(100, 8), wide: true });
    // Its own past would more than double the price: the middle of all three instead.
    expect(blendMethods(apart, 40)).toEqual({ value: expect.closeTo(20, 8), wide: true });
  });
  it('reads past price to sales only where the share counts are comparable', () => {
    const input = company(yearsOf(2018, 7, 0));
    expect(ownYearlyMultiple(input, (year) => year.revenue)).toBeCloseTo(2, 1);
    input.fundamentals = { ...input.fundamentals, shares: 100_000 };
    expect(ownYearlyMultiple(input, (year) => year.revenue)).toBeNull();
  });
  it('compares with the whole market only when asked to', () => {
    const others = peers({ sic: '7000' });
    expect(peerMedian(others, { cik: '1', sic: '3999' }, (peer) => peer.pe)).toBeNull();
    expect(peerMedian(others, { cik: '1', sic: '3999' }, (peer) => peer.pe, true)).toMatchObject({ count: 6, sic: '' });
  });
});

describe('a company whose accounts cannot be read', () => {
  const figures = { shares: 100, eps: 2, revenue: 1500, periodEnd: '2025-03-31' };
  const abroad = (change = {}, sic = '3999') => valueFromFigures(
    { symbol: 'ADR', cik: '9', sic, price: 25, date: DATE, figures: { ...figures, ...change }, refusal: 'foreign-currency' }, { peers: peers(), riskFree: 0.04 });
  it('is valued on twelve months of profit and sales', () => {
    const result = abroad();
    if (result.status !== 'available') throw new Error(result.reason);
    expect(result.methods.map((method) => [method.id, method.value])).toEqual([['sector-pe', 33], ['sector-ps', 30]]);
    expect(result.rough).toEqual(['foreign']);
    expect(result.statement).toEqual({ periodEnd: '2025-03-31', filedAt: null, form: null });
  });
  it('keeps the first reason when there is nothing to go on', () => {
    expect(abroad({ eps: null, revenue: null })).toMatchObject({ status: 'unavailable', reason: 'foreign-currency' });
    expect(abroad({ periodEnd: null })).toMatchObject({ status: 'unavailable', reason: 'foreign-currency' });
  });
  it('does not price a bank on its sales', () => {
    expect(abroad({}, '6021').methods.map((method) => method.id)).toEqual(['sector-pe']);
  });
});

describe('what today\'s price expects', () => {
  it('comes after the methods, and stays out of the average', () => {
    const input = company(yearsOf(2018, 7, 0.05));
    const cheap = value(input);
    const dear = value({ ...input, price: 40 });
    if (cheap.status !== 'available' || dear.status !== 'available') throw new Error('expected values');
    const last = dear.reasons.at(-1)!;
    expect(last).toMatchObject({ id: 'reverse-dcf', years: 5 });
    if (last.id === 'reverse-dcf') expect(last.implied - last.past).toBeGreaterThan(C.reverseDcf.tellingGap);
    expect(dear.reasons).toHaveLength(4);
    expect(dear.methods.map((method) => method.id)).not.toContain('reverse-dcf');
  });
});

describe('tuned weights', () => {
  const errors = { steady: { dcf: { error: 0.4, samples: 500 }, 'own-pe': { error: 0.2, samples: 500 }, 'sector-pe': { error: 0.3, samples: 500 } } };
  const ids = ['dcf', 'own-pe', 'sector-pe'] as const;
  it('are used only when the backtest chose them and has enough samples', () => {
    expect(weightsFor('steady', ids, { useTuned: true, errors }).tuned).toBe(true);
    expect(weightsFor('steady', ids, { useTuned: false, errors }).used.get('dcf')).toBeCloseTo(0.4, 12);
    const few = { steady: { ...errors.steady, dcf: { error: 0.4, samples: C.calibration.minSamples - 1 } } };
    expect(weightsFor('steady', ids, { useTuned: true, errors: few }).tuned).toBe(false);
  });
});

describe('equity of common shareholders', () => {
  it('takes preferred stock off, and is unknown when only its dividends are stated', () => {
    expect(commonEquity({ equity: 100, preferred: 20, preferredDividends: 1 })).toBe(80);
    expect(commonEquity({ equity: 100, preferred: null, preferredDividends: null })).toBe(100);
    expect(commonEquity({ equity: 100, preferred: null, preferredDividends: 1 })).toBeNull();
    expect(commonEquity({ equity: null, preferred: 20, preferredDividends: 1 })).toBeNull();
  });
});

describe('a recipe for the kind of business', () => {
  const recipes = { chip: { weights: { 'own-ps': 0.5, 'own-pe': 0.5 }, cycle: false } };
  const read = (price: number) => {
    const result = valueCompany(company(yearsOf(2018, 7, 0.05), { profile: 'chip', price, closes: closes(price) }), { peers: peers(), market, riskFree: 0.04, calibration: NONE, recipes });
    if (result.status !== 'available') throw new Error(result.reason);
    return result;
  };
  it('counts only its own methods while they stay near the price', () => {
    const result = read(20);
    expect(result.methods.map((item) => item.id).sort()).toEqual(['own-pe', 'own-ps']);
    expect(result.assumptions.profile).toBe('chip');
    expect(result.rough).not.toContain('all-methods');
  });
  it('takes the middle of every method when it strays from the price, and says so', () => {
    const usual = company(yearsOf(2018, 7, 0.05), { profile: 'chip', closes: closes(20), price: 2 });
    const result = valueCompany(usual, { peers: peers(), market, riskFree: 0.04, calibration: NONE, recipes });
    if (result.status !== 'available') throw new Error(result.reason);
    expect(result.rough).toContain('all-methods');
    expect(result.methods.length).toBeGreaterThan(2);
    const sorted = result.methods.map((item) => item.value).sort((a, b) => a - b);
    const half = sorted.length / 2;
    expect(result.value).toBeCloseTo(sorted.length % 2 ? sorted[Math.floor(half)]! : (sorted[half - 1]! + sorted[half]!) / 2, 8);
    expect(result.methods.reduce((sum, item) => sum + item.weight, 0)).toBeCloseTo(1, 8);
  });
  it('changes nothing for a kind that has none', () => {
    const plain = value(company(yearsOf(2018, 7, 0.05)));
    const kept = valueCompany(company(yearsOf(2018, 7, 0.05), { profile: 'bank' }), { peers: peers(), market, riskFree: 0.04, calibration: NONE, recipes });
    expect(kept).toEqual(plain);
  });
});

describe('the band around a value', () => {
  const calibration: Calibration = { ...NONE, band: { width: { firm: 0.5, wide: 0.6, pooled: 0.7 } } };
  const read = (swing: number, price = 20) => {
    const result = value(company(yearsOf(2018, 7, 0.05), { closes: closes(20, swing), price }), peers(), calibration);
    if (result.status !== 'available') throw new Error(result.reason);
    return result;
  };
  it('is wider for a share that swings more, with the value in its middle', () => {
    const calm = read(0.02).band!;
    const wild = read(0.08);
    expect(wild.band!.high / wild.band!.low).toBeGreaterThan(calm.high / calm.low);
    expect(Math.sqrt(wild.band!.high * wild.band!.low)).toBeCloseTo(wild.value, 6);
  });
  it('is not given for a figure too far from the price, nor without a tested width', () => {
    const far = read(0.02, 1);
    expect(far.rough).toContain('far');
    expect(far.band).toBeUndefined();
    expect((value(company(yearsOf(2018, 7, 0.05))) as { band?: unknown }).band).toBeUndefined();
  });
  it('knows no swing from a short history', () => {
    expect(yearlySwing(closes(20).slice(-12), DATE)).toBeNull();
  });
});

describe('no leaps', () => {
  const method = (id: MethodId, value: number, weight: number) => ({ id, value, weight });
  const shown = (price: number) => settle({
    main: [method('own-ps', 83, 0.5), method('own-pe', 83, 0.5)], others: [{ id: 'dcf', value: 9 }, { id: 'sector-pe', value: 16 }, { id: 'sector-ps', value: 12 }], few: false, price,
  });
  it('moves a little when the price does, all the way from the recipe to every method', () => {
    for (let price = 90; price > 20; price *= 0.99) {
      expect(Math.abs(Math.log(shown(price * 0.99).value / shown(price).value))).toBeLessThan(0.06);
    }
    expect(shown(80).value).toBeCloseTo(83, 8);
    expect(shown(30)).toMatchObject({ value: 16, pooled: true });
  });
  it('gives weights that add up to one', () => {
    const result = settle({ main: [method('own-pe', 100, 1)], others: [{ id: 'dcf', value: 60 }], few: false, price: 70 });
    expect([...result.weights.values()].reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 12);
    expect(result.weights.get('own-pe')).toBeGreaterThan(result.weights.get('dcf')!);
    expect(result.weights.get('dcf')).toBeGreaterThan(0);
  });
});
