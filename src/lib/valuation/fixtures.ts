/** Company-facts payloads for tests: a December year end, quarters reported year to date. */

type Row = { start?: string; end: string; val: number; filed: string; form: string; accn: string; fy: number; fp: string };

export const FACT_TAGS = {
  revenue: 'Revenues', netIncome: 'NetIncomeLoss', cfo: 'NetCashProvidedByUsedInOperatingActivities', capex: 'PaymentsToAcquirePropertyPlantAndEquipment',
  sbc: 'ShareBasedCompensation', interest: 'InterestExpense', tax: 'IncomeTaxExpenseBenefit',
  pretax: 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', operatingIncome: 'OperatingIncomeLoss',
} as const;
export type FactName = keyof typeof FACT_TAGS;

export interface YearShape { year: number; values: Partial<Record<FactName, number>>; shares: number }

/**
 * One 10-K a year, filed 15 February, and three 10-Qs, each a quarter of the
 * year's figure. A quarter also restates the same stretch of the year before.
 */
export function companyFacts(years: readonly YearShape[], options: { throughQuarter?: 0 | 1 | 2 | 3; balance?: Partial<Record<string, number>> } = {}) {
  const units: Record<string, Record<string, Row[]>> = {};
  const add = (tag: string, unit: string, row: Row) => ((units[tag] ??= {})[unit] ??= []).push(row);
  const balance = { CashAndCashEquivalentsAtCarryingValue: 500, LongTermDebtNoncurrent: 300, LongTermDebtCurrent: 50, StockholdersEquity: 2000, ...options.balance };
  const quarterEnds = ['03-31', '06-30', '09-30'];
  years.forEach(({ year, values, shares }, index) => {
    const last = index === years.length - 1;
    const report = (end: string, share: number, filed: string, form: string, fp: string) => {
      const meta = { filed, form, accn: `0000000001-${String(year).slice(2)}-00000${fp === 'FY' ? 4 : fp[1]}`, fy: year, fp };
      for (const [name, value] of Object.entries(values)) {
        add(FACT_TAGS[name as FactName], 'USD', { start: `${year}-01-01`, end, val: value * share, ...meta });
        const before = years[index - 1]?.values[name as FactName];
        if (before !== undefined) add(FACT_TAGS[name as FactName], 'USD', { start: `${year - 1}-01-01`, end: end.replace(String(year), String(year - 1)), val: before * share, ...meta });
      }
      add('WeightedAverageNumberOfDilutedSharesOutstanding', 'shares', { start: `${year}-01-01`, end, val: shares, ...meta });
      for (const [tag, value] of Object.entries(balance)) if (value !== undefined) add(tag, 'USD', { end, val: value, ...meta });
    };
    quarterEnds.forEach((end, quarter) => {
      if (last && options.throughQuarter !== undefined && quarter >= options.throughQuarter) return;
      report(`${year}-${end}`, (quarter + 1) / 4, `${year}-${String(quarter * 3 + 5).padStart(2, '0')}-01`, '10-Q', `Q${quarter + 1}`);
    });
    if (!last || options.throughQuarter === undefined) report(`${year}-12-31`, 1, `${year + 1}-02-15`, '10-K', 'FY');
  });
  return { entityName: 'Test Co', facts: { 'us-gaap': Object.fromEntries(Object.entries(units).map(([tag, item]) => [tag, { units: item }])) } };
}

export const yearsOf = (from: number, count: number, growth: number, change: Partial<Record<FactName, number>> = {}, shares = 100): YearShape[] =>
  Array.from({ length: count }, (_, index) => {
    const revenue = 1000 * (1 + growth) ** index;
    const base: Record<FactName, number> = {
      revenue, netIncome: revenue * 0.1, cfo: revenue * 0.16, capex: revenue * 0.04, sbc: revenue * 0.01, interest: revenue * 0.01,
      tax: revenue * 0.025, pretax: revenue * 0.125, operatingIncome: revenue * 0.135,
    };
    return { year: from + index, shares, values: { ...base, ...Object.fromEntries(Object.entries(change).map(([name, ratio]) => [name, revenue * ratio!])) } };
  });
