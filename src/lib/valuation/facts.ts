import {
  ANNUAL_FORM, days, inferSplits, isoShift, mergeSeries, mergeSplits, ofSpan, readFacts, record, seriesOf, spanOf, splitFactor,
  type Fact, type Series,
} from '@/src/lib/financials/companyfacts';
import type { StockSplit } from '@/src/lib/financials/types';

/**
 * SEC company facts → what the valuation needs, as it was known on each filing day.
 *
 * `buildTimeline` replays the filings in order. Entry N uses only facts filed on
 * or before its own date, so a backtest that picks the last entry filed BEFORE a
 * day cannot see a later report or a later correction. `null` always means "not
 * reported"; nothing here turns a missing figure into zero.
 */

const FLOWS = {
  revenue: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'RevenuesNetOfInterestExpense', 'SalesRevenueNet', 'SalesRevenueGoodsNet', 'RealEstateRevenueNet'],
  netIncome: ['NetIncomeLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic', 'ProfitLoss'],
  preferredDividends: ['PreferredStockDividendsIncomeStatementImpact', 'DividendsPreferredStock', 'PreferredStockDividendsAndOtherAdjustments'],
  operatingIncome: ['OperatingIncomeLoss'],
  pretax: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'],
  tax: ['IncomeTaxExpenseBenefit'],
  operatingCashFlow: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
  capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
  sbc: ['ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense'],
  dividends: ['PaymentsOfDividendsCommonStock', 'PaymentsOfDividends'],
  // Property trusts only.
  depreciation: ['DepreciationDepletionAndAmortization', 'DepreciationAndAmortization', 'DepreciationAmortizationAndAccretionNet'],
  propertyGains: ['GainLossOnSaleOfProperties', 'GainsLossesOnSalesOfInvestmentRealEstate', 'GainLossOnSaleOfPropertyPlantEquipment', 'GainLossOnDispositionOfAssets1'],
  propertyImpairment: ['ImpairmentOfRealEstate', 'ImpairmentOfLongLivedAssetsHeldForUse', 'AssetImpairmentCharges'],
  maintenanceCapex: ['PaymentsForCapitalImprovements', 'PaymentsForTenantImprovements'],
} as const satisfies Record<string, readonly string[]>;

/**
 * Interest is read apart from the rest: the income-statement charge first, then
 * the cash paid. A company can move between these tags and their amounts differ
 * slightly by nature, so each period takes the first tag that states it.
 */
const INTEREST = ['InterestExpense', 'InterestExpenseNonoperating', 'InterestExpenseOperating', 'InterestExpenseDebt', 'InterestPaidNet', 'InterestPaid'];

const INSTANTS = {
  cash: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'],
  equity: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  preferred: ['PreferredStockValue', 'PreferredStockValueOutstanding', 'PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount', 'PreferredStockIncludingAdditionalPaidInCapital'],
} as const;
const SECURITIES = {
  current: ['MarketableSecuritiesCurrent', 'ShortTermInvestments', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'DebtSecuritiesCurrent', 'MarketableSecurities'],
  noncurrent: ['MarketableSecuritiesNoncurrent', 'AvailableForSaleSecuritiesDebtSecuritiesNoncurrent'],
};
const DEBT = {
  whole: ['DebtLongtermAndShorttermCombinedAmount', 'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities', 'NotesPayable'],
  currentTotal: ['DebtCurrent'],
  currentLongTerm: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'],
  shortTerm: ['ShortTermBorrowings', 'CommercialPaper'],
  noncurrent: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations'],
  longTermTotal: ['LongTermDebt'],
};
const SHARES = ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'];
const EPS = ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'];

const MONEY_TAGS = [...new Set([
  ...Object.values(FLOWS).flat(), ...INTEREST, ...Object.values(INSTANTS).flat(), ...Object.values(SECURITIES).flat(), ...Object.values(DEBT).flat(),
])];
/** Every us-gaap tag the model reads; the backtest keeps only these on disk. */
export const VALUATION_TAGS: readonly string[] = [...MONEY_TAGS, ...SHARES, ...EPS];

export type FlowId = keyof typeof FLOWS | 'interest';
export type Flows = Record<FlowId, number | null>;
export interface FiscalYear extends Flows {
  end: string;
  cash: number | null;
  securities: number | null;
  debt: number | null;
  equity: number | null;
  preferred: number | null;
  shares: number | null;
}

export interface Fundamentals {
  /** Day the newest fact in this picture was filed. */
  filedAt: string;
  form: string;
  /** Last day of the newest period. */
  periodEnd: string;
  /** Oldest first, ten at most. */
  years: FiscalYear[];
  ttm: Flows;
  balance: { cash: number | null; securities: number | null; debt: number | null; equity: number | null; preferred: number | null };
  /** Newest diluted average share count, on today's split basis. */
  shares: number | null;
}

/** What a P/E or P/AFFO history needs from each filing day. */
export interface EarningsPoint { filedAt: string; periodEnd: string; eps: number | null; affoPerShare: number | null }

export type CompanyFactsReading =
  | { status: 'ok'; timeline: Fundamentals[]; splits: StockSplit[] }
  | { status: 'foreign-currency' | 'foreign-filer' | 'no-statements' };

type Table = Map<string, Fact[]>;

function readTable(gaap: Record<string, unknown> | null): Table {
  const table: Table = new Map();
  for (const tag of MONEY_TAGS) table.set(tag, readFacts(gaap, tag, 'USD'));
  for (const tag of SHARES) table.set(tag, readFacts(gaap, tag, 'shares'));
  for (const tag of EPS) table.set(tag, readFacts(gaap, tag, 'USD/shares'));
  return table;
}

const instant = (series: Series, end: string) => series.byEnd.get(end)?.find((fact) => fact.start === null)?.val ?? null;
const near = (left: string, right: string, tolerance = 10) => Math.abs(days(left, right)) <= tolerance;

/**
 * Twelve months to `end`: the last full year, plus the year to date, minus the
 * same stretch a year before. All three are reported figures, which is why this
 * is preferred to adding quarters (a 10-K rarely states the fourth alone).
 */
export function trailingValue(series: Series, end: string): number | null {
  const whole = ofSpan(series, end, 'year');
  if (whole) return whole.val;
  const facts = [...series.byKey.values()];
  for (const span of ['nine-months', 'half', 'quarter'] as const) {
    const toDate = ofSpan(series, end, span);
    if (!toDate) continue;
    const year = facts.find((fact) => fact.start && spanOf(fact.start, fact.end) === 'year' && near(isoShift(fact.end, 1), toDate.start!));
    const before = year && facts.find((fact) => fact.start && near(fact.start, year.start!)
      && spanOf(fact.start, fact.end) === span && near(isoShift(fact.end, 365), end, 12));
    if (year && before) return year.val + toDate.val - before.val;
  }
  // Four quarters in a row, for a filer that states each one alone.
  let total = 0;
  let cursor = end;
  for (let index = 0; index < 4; index += 1) {
    const quarter = facts.find((fact) => fact.start && near(fact.end, cursor, 5) && spanOf(fact.start, fact.end) === 'quarter');
    if (!quarter) return null;
    total += quarter.val;
    cursor = isoShift(quarter.start!, -1);
  }
  return total;
}

function firstStated<T>(series: readonly Series[], read: (item: Series) => T | null): T | null {
  for (const item of series) {
    const found = read(item);
    if (found !== null) return found;
  }
  return null;
}

function debtAt(end: string, read: (tags: readonly string[]) => Series): number | null {
  const at = (tags: readonly string[]) => instant(read(tags), end);
  // A zero beside an unreported part does not show that the company owes nothing.
  const plus = (part: number, other: number | null) => part === 0 && other === null ? null : part + (other ?? 0);
  const [shortTerm, currentLongTerm, currentTotal, noncurrent, longTerm] =
    [DEBT.shortTerm, DEBT.currentLongTerm, DEBT.currentTotal, DEBT.noncurrent, DEBT.longTermTotal].map(at);
  const current = currentTotal ?? (shortTerm === null && currentLongTerm === null ? null : (shortTerm ?? 0) + (currentLongTerm ?? 0));
  if (noncurrent !== null) return plus(noncurrent, current);
  if (longTerm !== null) return plus(longTerm, shortTerm);
  const whole = at(DEBT.whole);
  if (whole !== null) return plus(whole, shortTerm);
  return current === null ? null : plus(current, null);
}

function securitiesAt(end: string, read: (tags: readonly string[]) => Series): number | null {
  const current = instant(read(SECURITIES.current), end);
  const noncurrent = instant(read(SECURITIES.noncurrent), end);
  return current === null && noncurrent === null ? null : (current ?? 0) + (noncurrent ?? 0);
}

function snapshot(table: Table, splits: readonly StockSplit[], filedAt: string): Fundamentals | null {
  const known = new Map<string, Fact[]>();
  const facts = (tag: string) => {
    let held = known.get(tag);
    if (!held) known.set(tag, held = (table.get(tag) ?? []).filter((fact) => fact.filed <= filedAt));
    return held;
  };
  const cache = new Map<readonly string[], Series>();
  const read = (tags: readonly string[]) => {
    let held = cache.get(tags);
    if (!held) cache.set(tags, held = seriesOf(mergeSeries(tags.map(facts))));
    return held;
  };
  const adjusted = (tags: readonly string[], perShare: boolean) => seriesOf(mergeSeries(tags.map(facts)).map((fact) => {
    const factor = splitFactor(fact.filed, splits);
    return factor === 1 ? fact : { ...fact, val: perShare ? fact.val / factor : fact.val * factor };
  }));

  const flowTags = Object.entries(FLOWS) as Array<[keyof typeof FLOWS, readonly string[]]>;
  const interest = INTEREST.map((tag) => seriesOf(facts(tag)));
  const income = read(FLOWS.netIncome);
  const sales = read(FLOWS.revenue);
  const periods = [...income.byKey.values(), ...sales.byKey.values()].filter((fact) => fact.start && spanOf(fact.start, fact.end));
  if (periods.length === 0) return null;
  const periodEnd = periods.reduce((max, fact) => fact.end > max ? fact.end : max, '');
  const newest = periods.filter((fact) => fact.end === periodEnd).sort((a, b) => a.filed.localeCompare(b.filed))[0]!;

  const flows = (value: (series: Series) => number | null): Flows => ({
    ...Object.fromEntries(flowTags.map(([id, tags]) => [id, value(read(tags))])) as Record<keyof typeof FLOWS, number | null>,
    interest: firstStated(interest, value),
  });

  const yearEnds = [...new Set(periods
    .filter((fact) => ANNUAL_FORM.test(fact.form) && spanOf(fact.start!, fact.end) === 'year')
    .map((fact) => fact.end))].sort().slice(-10);
  const shareSeries = adjusted(SHARES, false);
  const epsSeries = adjusted(EPS, true);
  const balanceAt = (end: string) => ({
    cash: instant(read(INSTANTS.cash), end),
    securities: securitiesAt(end, read),
    debt: debtAt(end, read),
    equity: instant(read(INSTANTS.equity), end),
    preferred: instant(read(INSTANTS.preferred), end),
  });
  const years = yearEnds.map((end): FiscalYear => ({
    end,
    ...flows((series) => ofSpan(series, end, 'year')?.val ?? null),
    ...balanceAt(end),
    shares: ofSpan(shareSeries, end, 'year')?.val ?? null,
  }));

  const latestShares = [...shareSeries.byKey.values()].filter((fact) => fact.start && fact.val > 0 && spanOf(fact.start, fact.end))
    .sort((a, b) => b.end.localeCompare(a.end) || days(a.start!, a.end) - days(b.start!, b.end))[0];
  const scale = shareScale(years, epsSeries);
  return {
    filedAt, form: newest.form, periodEnd, years,
    ttm: flows((series) => trailingValue(series, periodEnd)),
    balance: balanceAt(periodEnd),
    shares: scale === null || !latestShares || days(latestShares.end, periodEnd) > 10 ? null : latestShares.val * scale,
  };
}

/**
 * Some filings state shares in thousands or millions, or for one class only. Net
 * income over shares then misses the company's own EPS. A miss of exactly a thousand
 * or a million is a unit and is put right; any other miss, and the count is not used.
 */
function shareScale(years: readonly FiscalYear[], eps: Series): number | null {
  const year = years.at(-1);
  const stated = year && (ofSpan(eps, year.end, 'year')?.val ?? null);
  if (!year || !year.shares || year.netIncome === null || stated === null || Math.abs(stated!) < 0.1) return 1;
  const ratio = (year.netIncome - (year.preferredDividends ?? 0)) / year.shares / stated!;
  return [1, 1_000, 1_000_000].find((scale) => ratio / scale > 0.7 && ratio / scale < 1.4) ?? null;
}

const PERIODIC = /^10-[KQ]T?(?:\/A)?$/;

export function readCompanyFacts(payload: unknown, marketSplits: readonly StockSplit[], since = '0000-00-00'): CompanyFactsReading {
  const facts = record(record(payload)?.facts);
  const gaap = record(facts?.['us-gaap']);
  const table = readTable(gaap);
  const income = FLOWS.netIncome.flatMap((tag) => table.get(tag) ?? []);
  if (income.length === 0) {
    const otherCurrency = Object.keys(record(record(gaap?.NetIncomeLoss)?.units) ?? record(record(gaap?.ProfitLoss)?.units) ?? {}).some((unit) => unit !== 'USD');
    return { status: otherCurrency || facts?.['ifrs-full'] ? 'foreign-currency' : 'no-statements' };
  }
  // A foreign filer's shares may not equal the ones that trade in New York.
  const latest = income.reduce((max, fact) => fact.filed > max.filed ? fact : max);
  if (!PERIODIC.test(latest.form)) return { status: 'foreign-filer' };

  const shareFacts = mergeSeries(SHARES.map((tag) => table.get(tag) ?? []));
  const splits = mergeSplits(marketSplits, inferSplits(shareFacts));
  const dates = [...new Set([...income, ...FLOWS.revenue.flatMap((tag) => table.get(tag) ?? [])]
    .filter((fact) => PERIODIC.test(fact.form)).map((fact) => fact.filed))].sort().filter((date) => date >= since);
  const timeline = dates.flatMap((date) => snapshot(table, splits, date) ?? []);
  return timeline.length ? { status: 'ok', timeline, splits } : { status: 'no-statements' };
}

/** The last picture filed BEFORE `date`. Same-day filings do not count. */
export function knownBefore<T extends { filedAt: string }>(items: readonly T[], date: string): T | null {
  let found: T | null = null;
  for (const item of items) {
    if (item.filedAt >= date) break;
    found = item;
  }
  return found;
}

/**
 * Adjusted funds from operations: profit with property depreciation, sale gains
 * and write-downs taken out, less spending that keeps buildings in use. Needs all
 * but write-downs, which a trust leaves out in a year without any; leaving them out
 * can only make the figure smaller.
 */
export function affo(flows: Flows): number | null {
  const { netIncome, depreciation, maintenanceCapex, propertyGains, propertyImpairment } = flows;
  if (netIncome === null || depreciation === null || maintenanceCapex === null || propertyGains === null) return null;
  return netIncome - (flows.preferredDividends ?? 0) + depreciation - propertyGains + (propertyImpairment ?? 0) - maintenanceCapex;
}

export function earningsPoint(item: Fundamentals): EarningsPoint {
  const { shares, ttm } = item;
  const common = commonIncome(ttm);
  const funds = affo(ttm);
  return {
    filedAt: item.filedAt, periodEnd: item.periodEnd,
    eps: shares && common !== null ? common / shares : null,
    affoPerShare: shares && funds !== null ? funds / shares : null,
  };
}

/** Profit left for common shareholders. A company without preferred stock states none. */
export const commonIncome = (flows: Pick<Flows, 'netIncome' | 'preferredDividends'>) =>
  flows.netIncome === null ? null : flows.netIncome - (flows.preferredDividends ?? 0);
