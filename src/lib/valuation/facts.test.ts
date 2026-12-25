import { describe, expect, it } from 'vitest';
import { affo, commonIncome, earningsPoint, knownBefore, readCompanyFacts, type Flows, type Fundamentals } from './facts';
import { companyFacts, yearsOf } from './fixtures';

type Payload = ReturnType<typeof companyFacts>;
const rows = (payload: Payload, tag: string, unit = 'USD') => payload.facts['us-gaap'][tag]!.units[unit]!;
function read(payload: unknown, splits: Parameters<typeof readCompanyFacts>[1] = []) {
  const result = readCompanyFacts(payload, splits);
  if (result.status !== 'ok') throw new Error(result.status);
  return result.timeline;
}
const at = (timeline: Fundamentals[], date: string) => knownBefore(timeline, date)!;

describe('twelve-month figures', () => {
  it('is the full year on the day a 10-K arrives', () => {
    const latest = read(companyFacts(yearsOf(2020, 4, 0.1))).at(-1)!;
    expect(latest).toMatchObject({ form: '10-K', periodEnd: '2023-12-31' });
    expect(latest.ttm.revenue).toBeCloseTo(1331, 6);
  });
  it('is last year plus this year to date minus the same stretch last year', () => {
    const latest = read(companyFacts(yearsOf(2020, 4, 0.1), { throughQuarter: 2 })).at(-1)!;
    expect(latest.periodEnd).toBe('2023-06-30');
    expect(latest.ttm.revenue).toBeCloseTo(1210 + 1331 / 2 - 1210 / 2, 6);
    expect(latest.ttm.operatingCashFlow).toBeCloseTo(0.16 * (1210 / 2 + 1331 / 2), 6);
  });
  it('has no figure rather than a partial one when a stretch is missing', () => {
    const payload = companyFacts(yearsOf(2020, 4, 0.1), { throughQuarter: 2 });
    payload.facts['us-gaap'].ShareBasedCompensation!.units.USD = rows(payload, 'ShareBasedCompensation').filter((row) => row.end !== '2022-06-30');
    expect(read(payload).at(-1)!.ttm.sbc).toBeNull();
    expect(read(payload).at(-1)!.ttm.revenue).not.toBeNull();
  });
});

describe('share counts in other units', () => {
  const stating = (shares: number, eps: number) => {
    const payload = companyFacts(yearsOf(2020, 4, 0), {}) as Payload;
    for (const row of rows(payload, 'WeightedAverageNumberOfDilutedSharesOutstanding', 'shares')) row.val = shares;
    const year = rows(payload, 'NetIncomeLoss').find((row) => row.end === '2023-12-31')!;
    payload.facts['us-gaap'].EarningsPerShareDiluted = { units: { 'USD/shares': [{ ...year, val: eps }] } };
    return read(payload).at(-1)!.shares;
  };
  it('are put right when the company\'s own EPS shows thousands, and dropped otherwise', () => {
    // Net income is 100.
    expect(stating(0.1, 1)).toBe(100);
    expect(stating(100, 1)).toBe(100);
    expect(stating(5, 1)).toBeNull();
  });
});

describe('repeated and amended reports', () => {
  it('counts an amended year once and takes the newer figure from its filing day on', () => {
    const payload = companyFacts(yearsOf(2020, 3, 0));
    const original = rows(payload, 'Revenues').find((row) => row.end === '2022-12-31')!;
    rows(payload, 'Revenues').push({ ...original, val: 900, filed: '2023-04-01', form: '10-K/A', accn: '0000000001-23-000009' });
    const timeline = read(payload);
    expect(at(timeline, '2023-03-01').ttm.revenue).toBe(1000);
    const after = at(timeline, '2023-04-02');
    expect(after.ttm.revenue).toBe(900);
    expect(after.years.filter((year) => year.end === '2022-12-31')).toHaveLength(1);
  });
});

describe('nothing from the future', () => {
  it('does not know a report on the day it is filed, and knows it the day after', () => {
    const timeline = read(companyFacts(yearsOf(2019, 5, 0.1)));
    expect(at(timeline, '2023-02-15').periodEnd).toBe('2022-09-30');
    expect(at(timeline, '2023-02-16').periodEnd).toBe('2022-12-31');
    expect(knownBefore(timeline, '2019-01-01')).toBeNull();
  });
  it('gives the same picture of a past day whether or not later filings exist', () => {
    const early = read(companyFacts(yearsOf(2019, 3, 0.1))).at(-1)!;
    const later = yearsOf(2019, 6, 0.1);
    later[4]!.values.revenue = 99_999;
    expect(at(read(companyFacts(later)), '2022-02-16')).toEqual(early);
  });
});

describe('share splits', () => {
  it('puts old share counts on today\'s basis and leaves new ones alone', () => {
    const years = yearsOf(2020, 4, 0).map((year) => ({ ...year, shares: year.year >= 2023 ? 1000 : 100 }));
    const timeline = read(companyFacts(years), [{ date: '2023-03-10', ratio: 10 }]);
    // Before the split and after it, the same business earns the same per share.
    expect(earningsPoint(at(timeline, '2022-06-01')).eps).toBeCloseTo(0.1, 10);
    expect(earningsPoint(timeline.at(-1)!).eps).toBeCloseTo(0.1, 10);
  });
  it('handles a reverse split', () => {
    const timeline = read(companyFacts(yearsOf(2020, 3, 0)), [{ date: '2023-06-01', ratio: 0.1 }]);
    expect(timeline.at(-1)!.shares).toBeCloseTo(10, 10);
  });
});

describe('missing and unusable figures', () => {
  it('keeps an unreported figure null, never zero', () => {
    const payload = companyFacts(yearsOf(2020, 3, 0));
    delete payload.facts['us-gaap'].ShareBasedCompensation;
    delete payload.facts['us-gaap'].InterestExpense;
    const latest = read(payload).at(-1)!;
    expect(latest.ttm.sbc).toBeNull();
    expect(latest.ttm.interest).toBeNull();
    expect(latest.balance.securities).toBeNull();
  });
  it('adds borrowings up, and does not read a lone zero as no debt', () => {
    expect(read(companyFacts(yearsOf(2020, 3, 0))).at(-1)!.balance.debt).toBe(350);
    const lone = companyFacts(yearsOf(2020, 3, 0), { balance: { LongTermDebtNoncurrent: 0, LongTermDebtCurrent: undefined } });
    expect(read(lone).at(-1)!.balance.debt).toBeNull();
  });
  it('falls back to another tag the company used for the same thing', () => {
    const payload = companyFacts(yearsOf(2020, 4, 0.1));
    const old = rows(payload, 'Revenues').filter((row) => row.end < '2022');
    payload.facts['us-gaap'].Revenues!.units.USD = rows(payload, 'Revenues').filter((row) => row.end >= '2022');
    payload.facts['us-gaap'].SalesRevenueNet = { units: { USD: old } };
    expect(read(payload).at(-1)!.years.map((year) => year.revenue)).toEqual([1000, 1100, 1210, 1331].map((value) => expect.closeTo(value, 6)));
  });
  it('drops a share count that contradicts the company\'s own EPS', () => {
    const payload = companyFacts(yearsOf(2020, 3, 0));
    payload.facts['us-gaap'].EarningsPerShareDiluted = { units: { 'USD/shares': [{ ...rows(payload, 'Revenues').find((row) => row.end === '2022-12-31')!, val: 1000 }] } };
    expect(read(payload).at(-1)!.shares).toBeNull();
  });
  it('says why accounts cannot be used', () => {
    expect(readCompanyFacts({ facts: {} }, []).status).toBe('no-statements');
    expect(readCompanyFacts({ facts: { 'ifrs-full': {} } }, []).status).toBe('foreign-currency');
    const euro = companyFacts(yearsOf(2020, 3, 0));
    for (const item of Object.values(euro.facts['us-gaap'])) if (item.units.USD) { item.units.EUR = item.units.USD; delete item.units.USD; }
    expect(readCompanyFacts(euro, []).status).toBe('foreign-currency');
    const foreign = JSON.parse(JSON.stringify(companyFacts(yearsOf(2020, 3, 0))).replaceAll('"10-K"', '"20-F"')) as unknown;
    expect(readCompanyFacts(foreign, []).status).toBe('foreign-filer');
  });
});

describe('adjusted funds from operations', () => {
  const flows = { netIncome: 100, depreciation: 200, propertyGains: 30, propertyImpairment: 10, maintenanceCapex: 20, preferredDividends: null } as Flows;
  it('takes out depreciation, sale gains and write-downs, then upkeep', () => {
    expect(affo(flows)).toBe(100 + 200 - 30 + 10 - 20);
  });
  it('has no answer without upkeep or depreciation', () => {
    expect(affo({ ...flows, maintenanceCapex: null })).toBeNull();
    expect(affo({ ...flows, depreciation: null })).toBeNull();
  });
  it('leaves common shareholders what preferred ones do not take', () => {
    expect(commonIncome({ netIncome: 100, preferredDividends: 8 })).toBe(92);
    expect(commonIncome({ netIncome: null, preferredDividends: 8 })).toBeNull();
  });
});
