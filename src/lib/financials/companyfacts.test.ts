import { describe, expect, it } from 'vitest';
import { inferSplits, mergeSplits, parseCompanyFacts, spanOf, type ParseOptions } from './companyfacts';
import { priceToEarnings, summarizePeriod, yearEarlier } from './presentation';
import type { CompanyFinancials } from './types';

/** Test inputs only: a made-up company, never shown to a reader. */
type Row = { start?: string; end: string; val: number; filed: string; form?: string; fy?: number; fp?: string; accn?: string };
const facts = (tags: Record<string, { unit?: string; rows: Row[] }>, taxonomy = 'us-gaap') => ({
  entityName: 'Test Co',
  facts: { [taxonomy]: Object.fromEntries(Object.entries(tags).map(([tag, { unit = 'USD', rows }]) => [tag, {
    units: { [unit]: rows.map((row) => ({ form: '10-Q', ...row })) },
  }])) },
});
const parse = (payload: unknown, options: Partial<ParseOptions> = {}) =>
  parseCompanyFacts(payload, { symbol: 'TEST', cik: '1', ...options });

const Q1 = { start: '2025-01-01', end: '2025-03-31', filed: '2025-05-01', fy: 2025, fp: 'Q1' };
const Q2 = { start: '2025-04-01', end: '2025-06-30', filed: '2025-08-01', fy: 2025, fp: 'Q2' };
const Q3 = { start: '2025-07-01', end: '2025-09-30', filed: '2025-11-01', fy: 2025, fp: 'Q3' };
const H1 = { ...Q2, start: '2025-01-01' };
const NINE = { ...Q3, start: '2025-01-01' };
const FY = { start: '2025-01-01', end: '2025-12-31', filed: '2026-02-15', form: '10-K', fy: 2025, fp: 'FY' };

const yearOf = (q1: number, q2: number, q3: number, year: number) => [
  { ...Q1, val: q1 }, { ...Q2, val: q2 }, { ...H1, val: q1 + q2 },
  { ...Q3, val: q3 }, { ...NINE, val: q1 + q2 + q3 }, { ...FY, val: year },
];

describe('telling a quarter from a year to date', () => {
  it('classifies by length, including 52/53-week and 12/12/12/16-week years', () => {
    expect(spanOf('2025-01-01', '2025-03-31')).toBe('quarter');
    expect(spanOf('2026-05-11', '2026-08-30')).toBe('quarter');
    expect(spanOf('2025-01-01', '2025-06-30')).toBe('half');
    expect(spanOf('2025-09-01', '2026-05-10')).toBe('nine-months');
    expect(spanOf('2025-01-01', '2025-12-31')).toBe('year');
    expect(spanOf('2025-01-01', '2025-05-15')).toBeNull();
  });

  it('never prints a six- or nine-month total as a quarter', () => {
    const data = parse(facts({ Revenues: { rows: yearOf(100, 110, 120, 460) }, NetIncomeLoss: { rows: yearOf(10, 11, 12, 46) } }))!;
    expect(data.quarters.map((item) => item.values.revenue)).toEqual([100, 110, 120, 130]);
    expect(data.annual.map((item) => item.values.revenue)).toEqual([460]);
  });

  it('subtracts the earlier total when only the year to date is reported', () => {
    const data = parse(facts({
      Revenues: { rows: yearOf(100, 110, 120, 460) }, NetIncomeLoss: { rows: yearOf(10, 11, 12, 46) },
      NetCashProvidedByUsedInOperatingActivities: { rows: [{ ...Q1, val: 20 }, { ...H1, val: 45 }, { ...NINE, val: 75 }, { ...FY, val: 100 }] },
    }))!;
    expect(data.quarters.map((item) => item.values.operatingCashFlow)).toEqual([20, 25, 30, 25]);
    expect(data.quarters[0].derived).not.toContain('operatingCashFlow');
    expect(data.quarters[1].derived).toContain('operatingCashFlow');
  });
});

describe('the fourth quarter', () => {
  const payload = facts({
    Revenues: { rows: yearOf(100, 110, 120, 460) }, NetIncomeLoss: { rows: yearOf(10, 11, 12, 46) },
    EarningsPerShareDiluted: { unit: 'USD/shares', rows: yearOf(1, 1.1, 1.2, 4.6) },
    WeightedAverageNumberOfDilutedSharesOutstanding: { unit: 'shares', rows: [{ ...Q1, val: 10 }, { ...Q2, val: 10 }, { ...Q3, val: 10 }, { ...FY, val: 10 }] },
  });

  it('is the full year minus nine months, and is marked as worked out', () => {
    const fourth = parse(payload)!.quarters.at(-1)!;
    expect(fourth).toMatchObject({ fiscalYear: 2025, fiscalQuarter: 4, periodEnd: '2025-12-31' });
    expect(fourth.values).toMatchObject({ revenue: 130, netIncome: 13 });
    expect(fourth.derived).toEqual(expect.arrayContaining(['revenue', 'netIncome']));
  });

  it('never gets an EPS or a share count by subtraction', () => {
    const fourth = parse(payload)!.quarters.at(-1)!;
    expect(fourth.values.dilutedEps).toBeUndefined();
    expect(fourth.values.dilutedShares).toBeUndefined();
  });

  it('is left out when nine months were never reported', () => {
    const rows = [{ ...Q1, val: 100 }, { ...FY, val: 460 }];
    expect(parse(facts({ Revenues: { rows }, NetIncomeLoss: { rows } }))!.quarters).toHaveLength(1);
  });

  it('uses the reported annual EPS when the year has just closed', () => {
    expect(parse(payload)!.ttm).toMatchObject({ dilutedEps: 4.6, epsMethod: 'full-year' });
  });

  it('falls back to income over diluted shares when a window holds a Q4 with no EPS', () => {
    const next = { start: '2026-01-01', end: '2026-03-31', filed: '2026-05-01', fy: 2026, fp: 'Q1' };
    const more = structuredClone(payload) as unknown as { facts: { 'us-gaap': Record<string, { units: Record<string, Row[]> }> } };
    const add = (tag: string, unit: string, val: number) => more.facts['us-gaap'][tag].units[unit].push({ form: '10-Q', ...next, val });
    add('Revenues', 'USD', 140); add('NetIncomeLoss', 'USD', 14); add('EarningsPerShareDiluted', 'USD/shares', 1.4);
    add('WeightedAverageNumberOfDilutedSharesOutstanding', 'shares', 10);
    const { ttm } = parse(more)!;
    expect(ttm).toMatchObject({ netIncome: 50, revenue: 500, epsMethod: 'income-over-shares' });
    expect(ttm!.dilutedEps).toBeCloseTo(5, 10);
  });
});

describe('duplicates and changing tags', () => {
  it('takes the newest filing for a period stated twice', () => {
    const data = parse(facts({
      Revenues: { rows: [{ ...Q1, val: 100 }, { ...Q1, val: 97, filed: '2026-05-01' }] }, NetIncomeLoss: { rows: [{ ...Q1, val: 10 }] },
    }))!;
    expect(data.quarters[0].values.revenue).toBe(97);
  });

  it('fills older periods from the tag used before, but not from one that disagrees', () => {
    const old = { start: '2024-01-01', end: '2024-12-31', filed: '2025-02-15', form: '10-K', fy: 2024, fp: 'FY' };
    const NetIncomeLoss = { rows: [{ ...old, val: 5 }, { ...FY, val: 6 }] };
    const data = parse(facts({ Revenues: { rows: [{ ...FY, val: 460 }] }, SalesRevenueNet: { rows: [{ ...old, val: 400 }] }, NetIncomeLoss }))!;
    expect(data.annual.map((item) => item.values.revenue)).toEqual([400, 460]);
    const conflicting = parse(facts({ Revenues: { rows: [{ ...FY, val: 460 }] }, SalesRevenueNet: { rows: [{ ...old, val: 400 }, { ...FY, val: 300 }] }, NetIncomeLoss }))!;
    expect(conflicting.annual.map((item) => item.values.revenue)).toEqual([undefined, 460]);
  });

  it('names the fiscal year the company uses, not the calendar one', () => {
    const year = { start: '2025-01-27', end: '2026-01-25', filed: '2026-02-25', form: '10-K', fy: 2026, fp: 'FY' };
    const quarter = { start: '2026-01-26', end: '2026-04-26', filed: '2026-05-20', fy: 2027, fp: 'Q1' };
    const rows = [{ ...year, val: 100 }, { ...quarter, val: 30 }];
    const data = parse(facts({ Revenues: { rows }, NetIncomeLoss: { rows } }))!;
    expect(data.annual[0].fiscalYear).toBe(2026);
    expect(data.quarters[0]).toMatchObject({ fiscalYear: 2027, fiscalQuarter: 1 });
  });
});

describe('share splits', () => {
  const prior = { start: '2024-01-01', end: '2024-03-31', filed: '2024-05-01', fy: 2024, fp: 'Q1' };
  const income = { rows: [{ ...prior, val: 100 }, { ...Q1, val: 100 }] };

  it('puts older per-share figures on today’s share count', () => {
    const data = parse(facts({
      Revenues: income, NetIncomeLoss: income,
      EarningsPerShareDiluted: { unit: 'USD/shares', rows: [{ ...prior, val: 10 }, { ...Q1, val: 1 }] },
      WeightedAverageNumberOfDilutedSharesOutstanding: { unit: 'shares', rows: [{ ...prior, val: 10 }, { ...Q1, val: 100 }] },
    }), { marketSplits: [{ date: '2024-06-10', ratio: 10 }] })!;
    expect(data.quarters.map((item) => item.values.dilutedEps)).toEqual([1, 1]);
    expect(data.quarters.map((item) => item.values.dilutedShares)).toEqual([100, 100]);
    expect(data.quarters.map((item) => item.values.netIncome)).toEqual([100, 100]);
  });

  it('finds a split from a restated share count, once, and handles a reverse split', () => {
    const fact = (val: number, filed: string) => ({ val, filed, start: prior.start, end: prior.end, form: '10-Q', accn: null, fy: null, fp: null });
    expect(inferSplits([fact(10, '2024-05-01'), fact(100.4, '2025-05-01')])).toEqual([{ date: '2025-05-01', ratio: 10 }]);
    expect(inferSplits([fact(100, '2024-05-01'), fact(10, '2025-05-01')])).toEqual([{ date: '2025-05-01', ratio: 0.1 }]);
    expect(inferSplits([fact(100, '2024-05-01'), fact(101, '2025-05-01')])).toEqual([]);
  });

  it('does not apply the same split twice when both sources know it', () => {
    expect(mergeSplits([{ date: '2024-06-10', ratio: 10 }], [{ date: '2024-08-28', ratio: 10 }])).toEqual([{ date: '2024-06-10', ratio: 10 }]);
  });
});

describe('P/E', () => {
  const company = (ttm: Partial<NonNullable<CompanyFinancials['ttm']>>, over: Partial<CompanyFinancials> = {}): CompanyFinancials => ({
    symbol: 'TEST', companyName: null, currency: 'USD', quarters: [], annual: [], splits: [], splitsVerified: true, foreignFiler: false,
    latestFiling: { form: '10-Q', periodEnd: '2025-09-30', filedAt: '2025-11-01', url: null },
    ttm: { periodEnd: '2025-09-30', revenue: 100, netIncome: 10, freeCashFlow: null, dilutedEps: 2, epsMethod: 'four-quarters', ...ttm },
    ...over,
  });

  it('divides the latest price by twelve months of diluted EPS', () => {
    expect(priceToEarnings(company({}), 50, 'USD')).toMatchObject({ kind: 'ratio', value: 25 });
  });
  it('says loss instead of a negative ratio', () => {
    expect(priceToEarnings(company({ netIncome: -10, dilutedEps: -2 }), 50, 'USD').kind).toBe('loss');
    expect(priceToEarnings(company({ netIncome: -10, dilutedEps: null, epsMethod: null }), 50, 'USD').kind).toBe('loss');
  });
  it('refuses to mix currencies, ADR ratios or an unchecked split', () => {
    expect(priceToEarnings(company({}, { currency: 'TWD' }), 50, 'USD').kind).toBe('unavailable');
    expect(priceToEarnings(company({}, { foreignFiler: true }), 50, 'USD').kind).toBe('unavailable');
    expect(priceToEarnings(company({}, { splitsVerified: false }), 50, 'USD').kind).toBe('unavailable');
  });
});

describe('the summary sentence', () => {
  const sentence = (now: [number, number], before: [number, number]) => {
    const period = (fiscalYear: number, [revenue, netIncome]: [number, number]) => ({
      periodEnd: `${fiscalYear}-12-31`, fiscalYear, fiscalQuarter: null, values: { revenue, netIncome }, derived: [],
    });
    const periods = [period(2024, before), period(2025, now)];
    return summarizePeriod(periods[1], yearEarlier(periods[1], periods));
  };
  it.each([
    [[120, 11], [100, 10], 'รายได้และกำไรเพิ่มขึ้นจากปีก่อน แต่อัตรากำไรลดลง'],
    [[120, 15], [100, 10], 'รายได้ กำไร และอัตรากำไรเพิ่มขึ้นจากปีก่อน'],
    [[120, 5], [100, 10], 'รายได้เพิ่มขึ้นจากปีก่อน แต่กำไรลดลง ทำให้อัตรากำไรลดลง'],
    [[80, 12], [100, 10], 'รายได้ลดลงจากปีก่อน แต่กำไรเพิ่มขึ้น ทำให้อัตรากำไรเพิ่มขึ้น'],
    [[120, -5], [100, 10], 'รายได้เพิ่มขึ้นจากปีก่อน แต่พลิกจากกำไรเป็นขาดทุน'],
    [[120, -5], [100, -10], 'รายได้เพิ่มขึ้นจากปีก่อน และขาดทุนลดลง'],
  ] as Array<[[number, number], [number, number], string]>)('%j against %j', (now, before, text) => {
    expect(sentence(now, before)).toBe(`ปีงบ 2025: ${text}`);
  });
});

it('answers nothing, not zeros, for a filer without statements', () => {
  expect(parse({ facts: {} })).toBeNull();
  expect(parse(null)).toBeNull();
});

describe('borrowings', () => {
  const debtOf = (tags: Record<string, number>) => {
    const rows = Object.fromEntries(Object.entries(tags).map(([tag, val]) => [tag, { rows: [{ end: Q1.end, filed: Q1.filed, val }] }]));
    return parse(facts({ NetIncomeLoss: { rows: [{ ...Q1, val: 5 }] }, ...rows }))!.quarters.at(-1)!.values.debt;
  };

  it('is zero only when every part is reported, never from a blank', () => {
    expect(debtOf({ LongTermDebtNoncurrent: 0, DebtCurrent: 0 })).toBe(0);
    expect(debtOf({ DebtLongtermAndShorttermCombinedAmount: 0 })).toBe(0);
    expect(debtOf({ LongTermDebtNoncurrent: 0 })).toBeUndefined();
    expect(debtOf({ ShortTermBorrowings: 0 })).toBeUndefined();
    expect(debtOf({ LongTermDebt: 0 })).toBeUndefined();
    expect(debtOf({})).toBeUndefined();
    expect(debtOf({ LongTermDebtNoncurrent: 7 })).toBe(7);
  });
});
