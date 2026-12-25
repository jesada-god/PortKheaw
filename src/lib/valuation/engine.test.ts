import { describe, expect, it } from 'vitest';
import { isoShift } from '@/src/lib/financials/companyfacts';
import { VALUATION_CONFIG as C } from './config';
import { commonEquity,
  classify, normalRatio, ownMultiple, peerMedian, peerPoint, revenueGrowth, valueCompany, weightsFor,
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
  symbol: `P${index}`, cik: String(100 + index), sic: '3999', pe: 14 + index, evSales: 2, pAffo: 15, margin: 0.12, ...change,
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
    const result = value(steady);
    if (result.status !== 'available') throw new Error(result.reason);
    expect(result.methods.map((method) => method.id).sort()).toEqual(['dcf', 'own-pe', 'sector-pe']);
    expect(result.methods.reduce((sum, method) => sum + method.weight, 0)).toBeCloseTo(1, 12);
    expect(result.value).toBeCloseTo(result.methods.reduce((sum, method) => sum + method.value * method.weight, 0), 10);
    expect(result.reasons.length).toBeLessThanOrEqual(3);
    expect(result.assumptions.normalEps).toBeCloseTo((1000 * 1.05 ** 6 * 0.1) / 100, 6);
  });
  it('drops a method it cannot work out and spreads the weight', () => {
    const result = value(steady, []);
    if (result.status !== 'available') throw new Error(result.reason);
    expect(result.methods.map((method) => [method.id, method.weight])).toEqual(expect.arrayContaining([['dcf', 0.5], ['own-pe', 0.5]]));
  });
  it('shows no number from one method alone', () => {
    const payload = company(yearsOf(2018, 7, 0.05));
    payload.fundamentals = { ...payload.fundamentals, balance: { ...payload.fundamentals.balance, debt: null } };
    expect(value(payload, [])).toMatchObject({ status: 'unavailable', reason: 'not-enough-data', methods: [{ id: 'own-pe' }] });
  });
  it('shows no number when methods are more than twice apart', () => {
    expect(value(steady, peers({ pe: 90 }))).toMatchObject({ status: 'unavailable', reason: 'methods-disagree' });
  });
  it('says a business that loses money is why there is no number', () => {
    expect(value(company(yearsOf(2018, 7, 0.02, { netIncome: -0.1, cfo: -0.05 })))).toMatchObject({ status: 'unavailable', reason: 'losses' });
  });
  it('refuses accounts that are too old', () => {
    const late = { ...steady, date: '2025-12-31' };
    expect(value(late)).toMatchObject({ status: 'unavailable', reason: 'old-statements' });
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

describe('what today\'s price expects', () => {
  it('replaces the reason that counts least, and stays out of the average', () => {
    const input = company(yearsOf(2018, 7, 0.05));
    const cheap = value(input);
    const dear = value({ ...input, price: 40 });
    if (cheap.status !== 'available' || dear.status !== 'available') throw new Error('expected values');
    const last = dear.reasons.at(-1)!;
    expect(last).toMatchObject({ id: 'reverse-dcf', years: 5 });
    if (last.id === 'reverse-dcf') expect(last.implied - last.past).toBeGreaterThan(C.reverseDcf.tellingGap);
    expect(dear.reasons).toHaveLength(3);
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
