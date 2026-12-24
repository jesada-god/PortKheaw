import type {
  CompanyFinancials,
  LineItemId,
  PeriodValues,
  StatementPeriod,
  StockSplit,
  TrailingTwelveMonths,
} from './types';

/**
 * SEC company facts → comparable quarters and years.
 *
 * The traps this file exists for:
 *  - a 10-Q reports the quarter AND the year to date under the same tag, so a
 *    fact is classified by its length in days, never by the form it came from;
 *  - a 10-K rarely reports the fourth quarter alone, so it is the year minus nine
 *    months — except per-share figures, which cannot be subtracted;
 *  - companies change tags, and the same period is filed several times, so tags
 *    fall back in order and the newest filing wins;
 *  - older filings are not restated for a later share split.
 */

const DAY_MS = 86_400_000;
const QUARTERS_SHOWN = 8;
const YEARS_SHOWN = 5;
/** Enough history for a year-on-year comparison of the oldest bar shown. */
const QUARTERS_KEPT = QUARTERS_SHOWN + 4;
const YEARS_KEPT = YEARS_SHOWN + 1;

type Kind = 'flow' | 'instant' | 'per-share' | 'share-average';

interface Concept {
  id: LineItemId;
  kind: Kind;
  usGaap: string[];
  ifrs: string[];
}

const CONCEPTS: Concept[] = [
  { id: 'revenue', kind: 'flow', usGaap: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'RevenuesNetOfInterestExpense', 'SalesRevenueNet', 'SalesRevenueGoodsNet'], ifrs: ['Revenue', 'RevenueFromContractsWithCustomers'] },
  { id: 'costOfRevenue', kind: 'flow', usGaap: ['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold'], ifrs: ['CostOfSales'] },
  { id: 'grossProfit', kind: 'flow', usGaap: ['GrossProfit'], ifrs: ['GrossProfit'] },
  { id: 'researchAndDevelopment', kind: 'flow', usGaap: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'], ifrs: ['ResearchAndDevelopmentExpense'] },
  { id: 'sellingGeneralAdmin', kind: 'flow', usGaap: ['SellingGeneralAndAdministrativeExpense'], ifrs: ['SellingGeneralAndAdministrativeExpense'] },
  { id: 'operatingIncome', kind: 'flow', usGaap: ['OperatingIncomeLoss'], ifrs: ['ProfitLossFromOperatingActivities'] },
  { id: 'incomeBeforeTax', kind: 'flow', usGaap: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'], ifrs: ['ProfitLossBeforeTax'] },
  { id: 'incomeTax', kind: 'flow', usGaap: ['IncomeTaxExpenseBenefit'], ifrs: ['IncomeTaxExpenseContinuingOperations'] },
  { id: 'netIncome', kind: 'flow', usGaap: ['NetIncomeLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic', 'ProfitLoss'], ifrs: ['ProfitLossAttributableToOwnersOfParent', 'ProfitLoss'] },
  { id: 'dilutedEps', kind: 'per-share', usGaap: ['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'], ifrs: ['DilutedEarningsLossPerShare'] },
  { id: 'dilutedShares', kind: 'share-average', usGaap: ['WeightedAverageNumberOfDilutedSharesOutstanding', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'], ifrs: ['AdjustedWeightedAverageShares'] },
  { id: 'cash', kind: 'instant', usGaap: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents', 'CashAndDueFromBanks'], ifrs: ['CashAndCashEquivalents'] },
  { id: 'shortTermInvestments', kind: 'instant', usGaap: ['MarketableSecuritiesCurrent', 'ShortTermInvestments', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent', 'DebtSecuritiesCurrent'], ifrs: ['CurrentFinancialAssetsAtFairValueThroughOtherComprehensiveIncome'] },
  { id: 'receivables', kind: 'instant', usGaap: ['AccountsReceivableNetCurrent', 'ReceivablesNetCurrent'], ifrs: ['TradeAndOtherCurrentReceivables'] },
  { id: 'inventory', kind: 'instant', usGaap: ['InventoryNet'], ifrs: ['Inventories'] },
  { id: 'currentAssets', kind: 'instant', usGaap: ['AssetsCurrent'], ifrs: ['CurrentAssets'] },
  { id: 'totalAssets', kind: 'instant', usGaap: ['Assets'], ifrs: ['Assets'] },
  { id: 'currentLiabilities', kind: 'instant', usGaap: ['LiabilitiesCurrent'], ifrs: ['CurrentLiabilities'] },
  { id: 'totalLiabilities', kind: 'instant', usGaap: ['Liabilities'], ifrs: ['Liabilities'] },
  { id: 'equity', kind: 'instant', usGaap: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'], ifrs: ['EquityAttributableToOwnersOfParent', 'Equity'] },
  { id: 'operatingCashFlow', kind: 'flow', usGaap: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'], ifrs: ['CashFlowsFromUsedInOperatingActivities'] },
  { id: 'capitalExpenditure', kind: 'flow', usGaap: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets', 'PaymentsForCapitalImprovements'], ifrs: ['PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'] },
  { id: 'dividendsPaid', kind: 'flow', usGaap: ['PaymentsOfDividends', 'PaymentsOfDividendsCommonStock'], ifrs: ['DividendsPaidClassifiedAsFinancingActivities'] },
  { id: 'shareBuybacks', kind: 'flow', usGaap: ['PaymentsForRepurchaseOfCommonStock'], ifrs: ['PaymentsToAcquireOrRedeemEntitysShares'] },
  { id: 'investingCashFlow', kind: 'flow', usGaap: ['NetCashProvidedByUsedInInvestingActivities'], ifrs: ['CashFlowsFromUsedInInvestingActivities'] },
  { id: 'financingCashFlow', kind: 'flow', usGaap: ['NetCashProvidedByUsedInFinancingActivities'], ifrs: ['CashFlowsFromUsedInFinancingActivities'] },
];

/** Used only to assemble borrowings and to fill a missing liabilities total. */
const DEBT_TAGS = {
  usGaap: {
    combined: ['DebtLongtermAndShorttermCombinedAmount'],
    currentTotal: ['DebtCurrent'],
    currentLongTerm: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'],
    shortTerm: ['ShortTermBorrowings', 'CommercialPaper'],
    noncurrent: ['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations'],
    longTermTotal: ['LongTermDebt'],
  },
  ifrs: {
    combined: ['Borrowings'],
    currentTotal: ['CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings'],
    currentLongTerm: ['CurrentPortionOfLongtermBorrowings'],
    shortTerm: ['ShorttermBorrowings'],
    noncurrent: ['LongtermBorrowings', 'NoncurrentPortionOfNoncurrentBorrowings'],
    longTermTotal: [] as string[],
  },
};

export const ANNUAL_FORM = /^(?:10-KT?|20-F|40-F)(?:\/A)?$/;
const ACCEPTED_FORM = /^(?:10-KT?|10-QT?|20-F|40-F|6-K)(?:\/A)?$/;

export interface Fact {
  val: number;
  start: string | null;
  end: string;
  filed: string;
  form: string;
  accn: string | null;
  fy: number | null;
  fp: string | null;
}

type Unknown = Record<string, unknown>;

export const record = (value: unknown): Unknown | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Unknown : null;

export const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export const isoShift = (date: string, by: number) => new Date(Date.parse(date) + by * DAY_MS).toISOString().slice(0, 10);

const newer = (left: Fact, right: Fact) =>
  `${left.filed}:${left.accn ?? ''}` > `${right.filed}:${right.accn ?? ''}`;

export function readFacts(taxonomy: Unknown | null, tag: string, unit: string): Fact[] {
  const rows = record(record(taxonomy?.[tag])?.units)?.[unit];
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((raw): Fact[] => {
    const row = record(raw);
    if (!row) return [];
    const { val, start, end, filed, form, accn, fy, fp } = row;
    if (typeof val !== 'number' || !Number.isFinite(val)) return [];
    if (typeof end !== 'string' || typeof filed !== 'string' || typeof form !== 'string') return [];
    if (!ACCEPTED_FORM.test(form)) return [];
    return [{
      val, end, filed, form,
      start: typeof start === 'string' ? start : null,
      accn: typeof accn === 'string' ? accn : null,
      fy: typeof fy === 'number' ? fy : null,
      fp: typeof fp === 'string' ? fp : null,
    }];
  });
}

/**
 * What a duration fact covers, from its length alone. The ranges also fit
 * 52/53-week years and retailers whose quarters run 12, 12, 12 and 16 weeks.
 */
export type Span = 'quarter' | 'half' | 'nine-months' | 'year';

export function spanOf(start: string, end: string): Span | null {
  const length = days(start, end);
  if (length >= 75 && length <= 125) return 'quarter';
  if (length >= 165 && length <= 200) return 'half';
  if (length >= 245 && length <= 290) return 'nine-months';
  if (length >= 345 && length <= 385) return 'year';
  return null;
}

/** One figure per (start, end), from the newest filing that states it. */
function latestByPeriod(facts: readonly Fact[]): Map<string, Fact> {
  const latest = new Map<string, Fact>();
  for (const fact of facts) {
    const key = `${fact.start ?? ''}|${fact.end}`;
    const held = latest.get(key);
    if (!held || newer(fact, held)) latest.set(key, fact);
  }
  return latest;
}

/**
 * Merges a company's alternative tags into one series.
 *
 * The tag the company uses NOW leads; the others only fill periods it lacks. A
 * tag that disagrees with the lead where both exist measures something else, so
 * it is left out rather than spliced in.
 */
function mergeTags(taxonomy: Unknown | null, tags: readonly string[], unit: string): Fact[] {
  return mergeSeries(tags.map((tag) => readFacts(taxonomy, tag, unit)));
}

/** `mergeTags` for facts already read, one list per tag in order of preference. */
export function mergeSeries(lists: readonly (readonly Fact[])[]): Fact[] {
  const series = lists
    .map((facts) => ({ facts }))
    .filter((item) => item.facts.length > 0)
    .map((item) => ({ ...item, latest: item.facts.reduce((max, fact) => fact.end > max ? fact.end : max, '') }));
  if (series.length === 0) return [];
  const newest = series.reduce((max, item) => item.latest > max ? item.latest : max, '');
  const lead = series.find((item) => item.latest === newest)!;
  const merged = [...lead.facts];
  const held = latestByPeriod(lead.facts);
  for (const item of series) {
    if (item === lead) continue;
    const other = latestByPeriod(item.facts);
    const disagrees = [...other].some(([key, fact]) => {
      const mine = held.get(key);
      return mine !== undefined && Math.abs(mine.val - fact.val) > Math.abs(mine.val) * 0.02;
    });
    if (disagrees) continue;
    for (const [key, fact] of other) {
      if (held.has(key)) continue;
      held.set(key, fact);
      merged.push(fact);
    }
  }
  return merged;
}

/* ------------------------------------------------------------------ splits */

const SPLIT_RATIOS = [1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 35, 40, 50, 60, 75, 80, 100, 150, 200];

function nearestSplitRatio(raw: number): number | null {
  if (!(raw > 0)) return null;
  const forward = raw >= 1;
  const size = forward ? raw : 1 / raw;
  const match = SPLIT_RATIOS.find((ratio) => Math.abs(size - ratio) / ratio <= 0.02);
  return match === undefined ? null : forward ? match : 1 / match;
}

/**
 * Finds splits from the filings themselves: the same period's share count, filed
 * before and after, differs by exactly the split ratio.
 */
export function inferSplits(shareFacts: readonly Fact[]): StockSplit[] {
  const byPeriod = new Map<string, Fact[]>();
  for (const fact of shareFacts) {
    const key = `${fact.start ?? ''}|${fact.end}`;
    byPeriod.set(key, [...byPeriod.get(key) ?? [], fact]);
  }
  const windows: Array<{ after: string; by: string; ratio: number }> = [];
  for (const facts of byPeriod.values()) {
    const ordered = [...facts].sort((a, b) => a.filed.localeCompare(b.filed));
    for (let index = 1; index < ordered.length; index += 1) {
      const before = ordered[index - 1];
      const after = ordered[index];
      const ratio = before.val > 0 ? nearestSplitRatio(after.val / before.val) : null;
      if (ratio !== null && before.filed < after.filed) windows.push({ after: before.filed, by: after.filed, ratio });
    }
  }
  windows.sort((a, b) => a.by.localeCompare(b.by));
  const events: typeof windows = [];
  for (const window of windows) {
    const same = events.find((event) => Math.abs(event.ratio - window.ratio) < 1e-9
      && window.after < event.by && event.after < window.by);
    if (same) {
      if (window.after > same.after) same.after = window.after;
      if (window.by < same.by) same.by = window.by;
    } else events.push({ ...window });
  }
  return events.map(({ by, ratio }) => ({ date: by, ratio })).sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * The market's own split dates, plus any the filings show that the market list
 * lacks. A market date replaces the filing-derived one for the same split.
 */
export function mergeSplits(market: readonly StockSplit[], inferred: readonly StockSplit[]): StockSplit[] {
  const extra = inferred.filter((split) => !market.some((known) =>
    Math.abs(known.ratio / split.ratio - 1) < 0.02
    // The first restated filing can trail the split by up to a full year.
    && known.date <= split.date && days(known.date, split.date) <= 400));
  return [...market, ...extra].sort((a, b) => b.date.localeCompare(a.date));
}

/** New shares per share as counted on `filed`. */
export const splitFactor = (filed: string, splits: readonly StockSplit[]) =>
  splits.reduce((factor, split) => filed < split.date ? factor * split.ratio : factor, 1);

function adjustForSplits(facts: readonly Fact[], kind: Kind, splits: readonly StockSplit[]): Fact[] {
  if (kind !== 'per-share' && kind !== 'share-average') return [...facts];
  return facts.map((fact) => {
    const factor = splitFactor(fact.filed, splits);
    if (factor === 1) return fact;
    return { ...fact, val: kind === 'per-share' ? fact.val / factor : fact.val * factor };
  });
}

/* ----------------------------------------------------------------- periods */

export interface Series { byKey: Map<string, Fact>; byEnd: Map<string, Fact[]> }

export function seriesOf(facts: readonly Fact[]): Series {
  const byKey = latestByPeriod(facts);
  const byEnd = new Map<string, Fact[]>();
  for (const fact of byKey.values()) byEnd.set(fact.end, [...byEnd.get(fact.end) ?? [], fact]);
  return { byKey, byEnd };
}

export const ofSpan = (series: Series, end: string, span: Span) =>
  series.byEnd.get(end)?.find((fact) => fact.start !== null && spanOf(fact.start, end) === span) ?? null;

const PREVIOUS_SPAN: Partial<Record<Span, Span>> = { half: 'quarter', 'nine-months': 'half', year: 'nine-months' };

/**
 * One quarter's figure: reported alone when it was, otherwise the year to date
 * minus the year to date a quarter earlier. Never used for per-share figures or
 * averages, where the subtraction is meaningless.
 */
export function quarterValue(
  series: Series,
  end: string,
  kind: Kind,
): { value: number; derived: boolean } | null {
  const alone = ofSpan(series, end, 'quarter');
  if (alone) return { value: alone.val, derived: false };
  if (kind !== 'flow') return null;
  for (const span of ['half', 'nine-months', 'year'] as const) {
    const total = ofSpan(series, end, span);
    if (!total) continue;
    const earlierSpan = PREVIOUS_SPAN[span]!;
    const earlier = [...series.byKey.values()].find((fact) => fact.start === total.start
      && fact.end < end && spanOf(fact.start!, fact.end) === earlierSpan
      && spanOf(isoShift(fact.end, 1), end) === 'quarter');
    if (earlier) return { value: total.val - earlier.val, derived: true };
  }
  return null;
}

const round = (value: number) => Number(value.toPrecision(15));

/** Which fiscal year and quarter an end date belongs to, from the year ends. */
function fiscalPosition(
  end: string,
  yearEnds: readonly string[],
  anchor: { end: string; year: number },
): { fiscalYear: number; fiscalQuarter: 1 | 2 | 3 | 4 } {
  const exact = yearEnds.find((yearEnd) => Math.abs(days(yearEnd, end)) <= 10);
  const offset = exact ? Math.round(days(anchor.end, exact) / 365.25) : Math.ceil(days(anchor.end, end) / 365.25);
  const fiscalYear = anchor.year + offset;
  if (exact) return { fiscalYear, fiscalQuarter: 4 };
  const sinceYearStart = days(anchor.end, end) - (offset - 1) * 365.25;
  const quarter = Math.min(4, Math.max(1, Math.round(sinceYearStart / 91.3)));
  return { fiscalYear, fiscalQuarter: quarter as 1 | 2 | 3 | 4 };
}

const EMPTY: Series = { byKey: new Map(), byEnd: new Map() };

export interface ParseOptions {
  symbol: string;
  cik: string;
  /** Splits from the price history, whose dates are exact. */
  marketSplits?: readonly StockSplit[];
}

export function parseCompanyFacts(payload: unknown, options: ParseOptions): CompanyFinancials | null {
  const root = record(payload);
  const facts = record(root?.facts);
  const gaap = record(facts?.['us-gaap']);
  const ifrs = record(facts?.['ifrs-full']);
  const candidates = [
    { taxonomy: gaap, key: 'usGaap' as const },
    { taxonomy: ifrs, key: 'ifrs' as const },
  ].flatMap((source) => {
    const currency = reportingCurrency(source.taxonomy, source.key);
    if (!currency) return [];
    const income = mergeTags(source.taxonomy, conceptOf('netIncome')[source.key], currency);
    const latest = income.reduce((max, fact) => fact.end > max ? fact.end : max, '');
    return latest ? [{ ...source, currency, latest }] : [];
  });
  // A company that moved between standards is read under the one it uses now.
  const source = candidates.sort((a, b) => b.latest.localeCompare(a.latest))[0];
  if (!source) return null;
  const { taxonomy, key, currency } = source;

  const rawShares = mergeTags(taxonomy, conceptOf('dilutedShares')[key], 'shares');
  const splits = mergeSplits(options.marketSplits ?? [], inferSplits(rawShares));

  const series = new Map<LineItemId, Series>();
  for (const concept of CONCEPTS) {
    const unit = concept.kind === 'per-share' ? `${currency}/shares`
      : concept.kind === 'share-average' ? 'shares' : currency;
    const merged = mergeTags(taxonomy, concept[key], unit);
    series.set(concept.id, seriesOf(adjustForSplits(merged, concept.kind, splits)));
  }
  const get = (id: LineItemId) => series.get(id) ?? EMPTY;
  const debtSeries = Object.fromEntries(Object.entries(DEBT_TAGS[key])
    .map(([name, tags]) => [name, seriesOf(mergeTags(taxonomy, tags, currency))])) as Record<keyof typeof DEBT_TAGS.usGaap, Series>;
  const liabilitiesAndEquity = seriesOf(mergeTags(taxonomy,
    key === 'usGaap' ? ['LiabilitiesAndStockholdersEquity'] : ['EquityAndLiabilities'], currency));
  const equityWithMinorities = seriesOf(mergeTags(taxonomy,
    key === 'usGaap' ? ['StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'StockholdersEquity'] : ['Equity'], currency));

  const flows = [...get('revenue').byKey.values(), ...get('netIncome').byKey.values()];
  const yearFacts = flows.filter((fact) => fact.start && spanOf(fact.start, fact.end) === 'year' && ANNUAL_FORM.test(fact.form));
  const yearEnds = [...new Set(yearFacts.map((fact) => fact.end))].sort();

  const anchor = fiscalAnchor([...readAll(taxonomy, conceptOf('netIncome')[key], currency), ...readAll(taxonomy, conceptOf('revenue')[key], currency)], yearEnds);
  if (!anchor) return null;

  const quarterEnds = [...new Set(flows
    .filter((fact) => fact.start && spanOf(fact.start, fact.end) !== null)
    .map((fact) => fact.end))].sort();

  const build = (end: string, annual: boolean): StatementPeriod | null => {
    const values: PeriodValues = {};
    const derived: LineItemId[] = [];
    for (const concept of CONCEPTS) {
      const held = get(concept.id);
      if (concept.kind === 'instant') {
        const fact = held.byEnd.get(end)?.find((item) => item.start === null);
        if (fact) values[concept.id] = fact.val;
      } else if (annual) {
        const fact = ofSpan(held, end, 'year');
        if (fact) values[concept.id] = round(fact.val);
      } else {
        const found = quarterValue(held, end, concept.kind);
        if (!found) continue;
        values[concept.id] = round(found.value);
        if (found.derived) derived.push(concept.id);
      }
    }
    if (values.revenue === undefined && values.netIncome === undefined) return null;
    if (values.grossProfit === undefined && values.revenue !== undefined && values.costOfRevenue !== undefined) {
      values.grossProfit = values.revenue - values.costOfRevenue;
    }
    if (values.operatingCashFlow !== undefined && values.capitalExpenditure !== undefined) {
      values.freeCashFlow = values.operatingCashFlow - values.capitalExpenditure;
    }
    const at = (item: Series) => item.byEnd.get(end)?.find((fact) => fact.start === null)?.val;
    if (values.totalLiabilities === undefined) {
      const total = at(liabilitiesAndEquity);
      const equity = at(equityWithMinorities);
      if (total !== undefined && equity !== undefined) values.totalLiabilities = total - equity;
    }
    const debt = borrowings(debtSeries, at);
    if (debt !== null) values.debt = debt;
    const position = fiscalPosition(end, yearEnds, anchor);
    return { periodEnd: end, fiscalYear: position.fiscalYear, fiscalQuarter: annual ? null : position.fiscalQuarter, values, derived };
  };

  const annual = yearEnds.slice(-YEARS_KEPT).flatMap((end) => build(end, true) ?? []);
  const quarters = quarterEnds.slice(-QUARTERS_KEPT).flatMap((end) => build(end, false) ?? []);
  if (annual.length === 0 && quarters.length === 0) return null;

  const lastEnd = [annual.at(-1)?.periodEnd, quarters.at(-1)?.periodEnd].filter((end): end is string => Boolean(end)).sort().at(-1)!;
  // The filing that first reported the latest period, not a later one repeating it.
  const filing = flows.filter((fact) => fact.end === lastEnd).sort((a, b) => a.filed.localeCompare(b.filed))[0];
  const accession = filing.accn;
  const latestAnnualForm = [...yearFacts].sort((a, b) => a.filed.localeCompare(b.filed)).at(-1)?.form ?? '';

  return {
    symbol: options.symbol,
    companyName: typeof root?.entityName === 'string' ? root.entityName : null,
    currency,
    quarters,
    annual,
    ttm: trailingTwelveMonths(quarters, annual),
    latestFiling: {
      form: filing.form,
      periodEnd: lastEnd,
      filedAt: filing.filed,
      url: accession && /^\d{10}-\d{2}-\d{6}$/.test(accession)
        ? `https://www.sec.gov/Archives/edgar/data/${Number(options.cik)}/${accession.replaceAll('-', '')}/${accession}-index.htm`
        : null,
    },
    splits: splits.filter((split) => split.date > (annual[0]?.periodEnd ?? quarters[0].periodEnd)),
    splitsVerified: true,
    foreignFiler: /^(?:20-F|40-F)/.test(latestAnnualForm),
  };
}

const conceptOf = (id: LineItemId) => CONCEPTS.find((concept) => concept.id === id)!;

const readAll = (taxonomy: Unknown | null, tags: readonly string[], unit: string) =>
  tags.flatMap((tag) => readFacts(taxonomy, tag, unit));

/**
 * The currency most of the income figures are stated in. A foreign filer often
 * adds a US-dollar convenience translation of the latest year only, which must
 * not be mistaken for the currency it reports in.
 */
function reportingCurrency(taxonomy: Unknown | null, key: 'usGaap' | 'ifrs'): string | null {
  const counts = new Map<string, number>();
  for (const tag of conceptOf('netIncome')[key]) {
    const units = record(record(taxonomy?.[tag])?.units);
    for (const unit of Object.keys(units ?? {})) {
      if (!/^[A-Z]{3}$/.test(unit)) continue;
      counts.set(unit, (counts.get(unit) ?? 0) + readFacts(taxonomy, tag, unit).length);
    }
  }
  const best = [...counts].filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1])[0];
  return best?.[0] ?? null;
}

/**
 * A known (year end, fiscal year) pair to count the others from.
 *
 * `fy` describes the FILING, so a prior-year figure repeated in a new report
 * carries the new year. Only the filing that first reported a period names it.
 */
function fiscalAnchor(facts: readonly Fact[], yearEnds: readonly string[]): { end: string; year: number } | null {
  const lastYearEnd = yearEnds.at(-1);
  if (lastYearEnd) {
    const first = facts.filter((fact) => fact.end === lastYearEnd && ANNUAL_FORM.test(fact.form))
      .sort((a, b) => a.filed.localeCompare(b.filed))[0];
    const calendar = Number(lastYearEnd.slice(0, 4));
    // A filer's own `fy` is occasionally mistyped; two years out is not a year end.
    const year = first?.fy && Math.abs(first.fy - calendar) <= 1 ? first.fy : calendar;
    return { end: lastYearEnd, year };
  }
  // Newly listed: only 10-Qs so far. Count back from the quarter's own label.
  const latest = [...facts].sort((a, b) => a.end.localeCompare(b.end) || b.filed.localeCompare(a.filed)).at(-1);
  const quarter = Number(latest?.fp?.match(/^Q([1-3])$/)?.[1]);
  if (!latest || !quarter || !latest.fy) return null;
  return { end: isoShift(latest.end, -Math.round(quarter * 91.3)), year: latest.fy - 1 };
}

function borrowings(
  series: Record<keyof typeof DEBT_TAGS.usGaap, Series>,
  at: (item: Series) => number | undefined,
): number | null {
  const combined = at(series.combined);
  if (combined !== undefined) return combined;
  const currentParts = [at(series.currentLongTerm), at(series.shortTerm)].filter((part): part is number => part !== undefined);
  const current = at(series.currentTotal) ?? (currentParts.length ? currentParts.reduce((sum, part) => sum + part, 0) : undefined);
  // A zero beside an unreported part does not show that the company owes nothing.
  const total = (part: number, other: number | undefined) => part === 0 && other === undefined ? null : part + (other ?? 0);
  const noncurrent = at(series.noncurrent);
  if (noncurrent !== undefined) return total(noncurrent, current);
  const longTerm = at(series.longTermTotal);
  if (longTerm !== undefined) return total(longTerm, at(series.shortTerm));
  return current === undefined ? null : total(current, undefined);
}

/** The latest four quarters in a row, or `null` when one is missing. */
export function lastFourQuarters(quarters: readonly StatementPeriod[]): StatementPeriod[] | null {
  const window = quarters.slice(-4);
  if (window.length < 4) return null;
  const consecutive = window.every((quarter, index) => index === 0
    || spanOf(isoShift(window[index - 1].periodEnd, 1), quarter.periodEnd) === 'quarter');
  return consecutive ? window : null;
}

export function trailingTwelveMonths(
  quarters: readonly StatementPeriod[],
  annual: readonly StatementPeriod[],
): TrailingTwelveMonths | null {
  const year = annual.at(-1);
  const quarter = quarters.at(-1);
  // The year just closed IS the last twelve months, and is reported whole.
  if (year && (!quarter || year.periodEnd >= quarter.periodEnd)) {
    const { revenue, netIncome, freeCashFlow, dilutedEps } = year.values;
    return {
      periodEnd: year.periodEnd,
      revenue: revenue ?? null,
      netIncome: netIncome ?? null,
      freeCashFlow: freeCashFlow ?? null,
      dilutedEps: dilutedEps ?? null,
      epsMethod: dilutedEps === undefined ? null : 'full-year',
    };
  }
  const window = lastFourQuarters(quarters);
  if (!window) return null;
  const sum = (id: LineItemId) => {
    const values = window.map((item) => item.values[id]);
    return values.every((value): value is number => value !== undefined)
      ? round(values.reduce((total, value) => total + value, 0)) : null;
  };
  const netIncome = sum('netIncome');
  let dilutedEps = sum('dilutedEps');
  let epsMethod: TrailingTwelveMonths['epsMethod'] = dilutedEps === null ? null : 'four-quarters';
  if (dilutedEps === null && netIncome !== null) {
    const shares = window.map((item) => item.values.dilutedShares).filter((value): value is number => value !== undefined && value > 0);
    if (shares.length > 0) {
      dilutedEps = netIncome / (shares.reduce((total, value) => total + value, 0) / shares.length);
      epsMethod = 'income-over-shares';
    }
  }
  return { periodEnd: window[3].periodEnd, revenue: sum('revenue'), netIncome, freeCashFlow: sum('freeCashFlow'), dilutedEps, epsMethod };
}
