import { days } from '@/src/lib/financials/companyfacts';
import { MODEL_VERSION, VALUATION_CONFIG as C, type Category, type MethodId } from './config';
import { commonIncome, knownBefore, type EarningsPoint, type FiscalYear, type Flows, type Fundamentals } from './facts';
import {
  adjustWeights, betaOf, cagr, clamp, costOfEquity, dcfPerShare, effectiveTaxRate, freeCashFlowToFirm, fullGrowthYears, impliedGrowth,
  median, normalizeWeights, residualIncomePerShare, returnOnCapital, terminalGrowth, weightedCostOfCapital, type DcfInput,
} from './models';
import type { Assumptions, MethodResult, Reason, UnavailableReason, ValuationResult } from './types';

/** A month's last close, on today's split basis. Oldest first. */
export interface MonthlyClose { date: string; close: number }

/** One company as its industry sees it on the valuation day. */
export interface PeerPoint {
  symbol: string;
  cik: string;
  sic: string;
  pe: number | null;
  evSales: number | null;
  pAffo: number | null;
  /** Normal free-cash-flow margin, for what a young business may grow into. */
  margin: number | null;
}

export interface CompanyInput {
  symbol: string;
  cik: string;
  sic: string;
  /** The newest accounts filed BEFORE `date`. */
  fundamentals: Fundamentals;
  /** Every filing day known before `date`, oldest first. */
  earnings: readonly EarningsPoint[];
  closes: readonly MonthlyClose[];
  price: number;
  date: string;
}

/** Past error of each method for each kind of company, from the backtest. */
export type Calibration = {
  useTuned: boolean;
  errors: Partial<Record<Category, Partial<Record<MethodId, { error: number; samples: number }>>>>;
};

const inRanges = (sic: string, ranges: readonly (readonly [number, number])[]) => {
  const code = Number(sic);
  return ranges.some(([from, to]) => code >= from && code <= to);
};

/** The last `count` fiscal years for which `read` has an answer, within the look-back. */
function recent<T>(years: readonly FiscalYear[], read: (year: FiscalYear) => T | null, count: number, lookback: number): T[] {
  const last = years.at(-1)?.end;
  return years.filter((year) => days(year.end, last!) <= (lookback - 1) * 365.25 + 20)
    .flatMap((year) => { const value = read(year); return value === null ? [] : [value]; })
    .slice(-count);
}

const flowMargin = (year: Flows): number | null => {
  const flow = freeCashFlowToFirm({ ...year, taxRate: effectiveTaxRate(year.tax, year.pretax) });
  return flow === null || year.revenue === null || year.revenue <= 0 ? null : flow / year.revenue;
};
const netMargin = (year: Flows): number | null => {
  const income = commonIncome(year);
  return income === null || year.revenue === null || year.revenue <= 0 ? null : income / year.revenue;
};

export function isCyclical(sic: string, years: readonly FiscalYear[]): boolean {
  if (inRanges(sic, C.category.cyclicalSic)) return true;
  const drops = years.filter((year, index) => {
    const before = index > 0 ? years[index - 1]!.revenue : null;
    return before !== null && before > 0 && year.revenue !== null && year.revenue / before - 1 <= -C.category.cyclicalDrop;
  });
  return drops.length >= C.category.cyclicalDrops;
}

/** The normal value of a yearly ratio: the middle of 3 years, or of 7–10 for a cyclical. */
export function normalRatio(years: readonly FiscalYear[], read: (year: FiscalYear) => number | null, cyclical: boolean): number | null {
  const values = cyclical
    ? recent(years, read, C.normal.cyclicalYears, C.normal.cyclicalYears)
    : recent(years, read, C.normal.years, C.normal.lookbackYears);
  return values.length >= (cyclical ? C.normal.cyclicalMinYears : C.normal.minYears) ? median(values) : null;
}

/** Growth before the model's limits: the middle of the 3- and 5-year yearly rates. */
export function revenueGrowth(years: readonly FiscalYear[]): { three: number | null; five: number | null; start: number | null } {
  const last = years.at(-1);
  const back = (count: number) => {
    const from = last && years.find((year) => Math.abs(days(year.end, last.end) - count * 365.25) <= 20);
    return from ? cagr(from.revenue, last.revenue, count) : null;
  };
  const three = back(3);
  const five = back(5);
  const middle = median([three, five].filter((value): value is number => value !== null));
  return { three, five, start: middle === null ? null : clamp(middle, C.dcf.growthMin, C.dcf.growthMax) };
}

/** Cyclical is decided before fast growth, so an upswing is not read as a trend. */
export function classify(sic: string, item: Fundamentals): Category {
  if (inRanges(sic, C.category.reitSic)) return 'reit';
  if (inRanges(sic, C.category.financialSic)) return 'financial';
  if (isCyclical(sic, item.years)) return 'cyclical';
  const growth = revenueGrowth(item.years).start;
  if (growth !== null && growth >= C.category.fastGrowth) {
    const income = commonIncome(item.ttm);
    if (income !== null && income <= 0) return 'unprofitable-growth';
    if (income !== null) return 'fast-growth';
  }
  return 'steady';
}

export function monthlyReturns(closes: readonly MonthlyClose[], before: string): Map<string, number> {
  const known = closes.filter((item) => item.date <= before).slice(-(C.beta.months + 1));
  const returns = new Map<string, number>();
  known.forEach((item, index) => {
    const previous = known[index - 1];
    if (previous && days(previous.date, item.date) <= 45) returns.set(item.date.slice(0, 7), item.close / previous.close - 1);
  });
  return returns;
}

/** The middle of five years of month-end multiples, each on the earnings known that day. */
export function ownMultiple(
  input: Pick<CompanyInput, 'earnings' | 'closes' | 'date'>,
  field: 'eps' | 'affoPerShare',
  limits: { max: number; months: number; minMonths: number },
): number | null {
  const values = input.closes.filter((item) => item.date <= input.date).slice(-limits.months).flatMap((item) => {
    const base = knownBefore(input.earnings, item.date);
    const per = base && days(base.periodEnd, item.date) <= C.staleDays ? base[field] : null;
    const multiple = per !== null && per > 0 ? item.close / per : null;
    return multiple !== null && multiple <= limits.max ? [multiple] : [];
  });
  return values.length >= limits.minMonths ? median(values) : null;
}

/**
 * Equity that belongs to common shareholders. A company that pays preferred
 * dividends but does not state the preferred stock leaves this unknown.
 */
export const commonEquity = (item: { equity: number | null; preferred: number | null; preferredDividends: number | null }) =>
  item.equity === null || (item.preferred === null && (item.preferredDividends ?? 0) > 0) ? null : item.equity - (item.preferred ?? 0);

const cashOf = (item: Fundamentals) => item.balance.cash === null ? null : item.balance.cash + (item.balance.securities ?? 0);
const multipleOf = (price: number, per: number | null | undefined, max: number) =>
  per !== null && per !== undefined && per > 0 && price / per <= max ? price / per : null;

export function peerPoint(input: Omit<CompanyInput, 'closes'>): PeerPoint {
  const { fundamentals: item, price } = input;
  const latest = input.earnings.at(-1);
  const cash = cashOf(item);
  const sales = item.ttm.revenue;
  const evSales = item.shares && cash !== null && item.balance.debt !== null && sales !== null && sales > 0
    ? (price * item.shares + item.balance.debt - cash) / sales : null;
  return {
    symbol: input.symbol, cik: input.cik, sic: input.sic,
    pe: multipleOf(price, latest?.eps, C.pe.max),
    pAffo: multipleOf(price, latest?.affoPerShare, C.pAffo.max),
    evSales: evSales !== null && evSales > 0 && evSales <= C.evSales.max ? evSales : null,
    margin: normalRatio(item.years, flowMargin, isCyclical(input.sic, item.years)),
  };
}

/** The middle of the closest group with enough companies. Never includes the company itself. */
export function peerMedian(
  peers: readonly PeerPoint[],
  self: Pick<CompanyInput, 'cik' | 'sic'>,
  read: (peer: PeerPoint) => number | null,
): { value: number; count: number; sic: string } | null {
  for (const digits of C.peers.sicDigits) {
    const group = self.sic.slice(0, digits);
    // Two share classes of one company are one opinion.
    const values = new Map<string, number>();
    for (const peer of peers) {
      const value = peer.cik === self.cik || !peer.sic.startsWith(group) ? null : read(peer);
      if (value !== null && !values.has(peer.cik)) values.set(peer.cik, value);
    }
    if (values.size >= C.peers.min) return { value: median([...values.values()])!, count: values.size, sic: group };
  }
  return null;
}

export function weightsFor(
  category: Category, available: readonly MethodId[], calibration: Calibration,
): { base: Map<MethodId, number>; used: Map<MethodId, number>; tuned: boolean } {
  const start = C.weights[category] as Partial<Record<MethodId, number>>;
  const base = normalizeWeights(new Map(available.map((id) => [id, start[id]!] as const)));
  const past = calibration.errors[category] ?? {};
  const enough = calibration.useTuned && available.every((id) => (past[id]?.samples ?? 0) >= C.calibration.minSamples);
  return enough
    ? { base, used: adjustWeights(base, new Map(available.map((id) => [id, past[id]!.error] as const))), tuned: true }
    : { base, used: base, tuned: false };
}

export function valueCompany(input: CompanyInput, context: {
  peers: readonly PeerPoint[];
  market: readonly MonthlyClose[];
  riskFree: number;
  calibration: Calibration;
}): ValuationResult {
  const { fundamentals: item, price, date } = input;
  const statement = { periodEnd: item.periodEnd, filedAt: item.filedAt, form: item.form };
  let category: Category | null = null;
  const unavailable = (reason: UnavailableReason, methods: MethodResult[] = []): ValuationResult =>
    ({ status: 'unavailable', reason, category, modelVersion: MODEL_VERSION, date, price, statement, methods });
  if (inRanges(input.sic, C.category.shellSic)) return unavailable('no-statements');
  if (days(item.periodEnd, date) > C.staleDays) return unavailable('old-statements');

  category = classify(input.sic, item);
  const cyclical = category === 'cyclical';
  const growth = revenueGrowth(item.years);
  const { ttm, balance, shares } = item;
  const cash = cashOf(item);
  const terminal = terminalGrowth(context.riskFree);
  const beta = betaOf(monthlyReturns(input.closes, date), monthlyReturns(context.market, date));
  const required = beta === null ? null : costOfEquity(context.riskFree, beta);
  const netIncomeMargin = normalRatio(item.years, netMargin, cyclical);
  const normalEps = netIncomeMargin !== null && ttm.revenue !== null && shares ? (ttm.revenue * netIncomeMargin) / shares : null;
  const ownPe = multipleOf(price, input.earnings.at(-1)?.eps, Number.POSITIVE_INFINITY);
  const values = new Map<MethodId, number>();
  const reasons = new Map<MethodId, Reason>();
  const assumptions: Assumptions = {
    category, riskFree: context.riskFree, beta, costOfEquity: required, terminalGrowth: terminal,
    growthStart: growth.start, growth3: growth.three, growth5: growth.five,
    netMargin: netIncomeMargin, normalEps, shares, cash, debt: balance.debt, revenue: ttm.revenue,
  };
  const add = (id: MethodId, value: number | null, reason: Reason) => {
    if (value === null || !Number.isFinite(value) || value <= 0) return;
    values.set(id, value);
    reasons.set(id, reason);
  };

  /* --------------------------------------------------- discounted cash flow */
  let reverse: Omit<DcfInput, 'growth'> | null = null;
  if (category === 'fast-growth' || category === 'steady' || cyclical || category === 'unprofitable-growth') {
    const young = category === 'unprofitable-growth';
    const mature = young ? peerMedian(context.peers, input, (peer) => peer.margin) : null;
    const margin = young ? flowMargin(ttm) : normalRatio(item.years, flowMargin, cyclical);
    if (margin !== null && (!young || mature) && beta !== null && growth.start !== null && ttm.revenue !== null && shares && cash !== null && balance.debt !== null) {
      const taxRate = effectiveTaxRate(ttm.tax, ttm.pretax);
      const wacc = weightedCostOfCapital({
        riskFree: context.riskFree, beta, marketCap: price * shares, debt: balance.debt, interest: ttm.interest, taxRate,
      });
      const roic = returnOnCapital({ operatingIncome: ttm.operatingIncome, taxRate, equity: balance.equity, debt: balance.debt, cash });
      const flatYears = fullGrowthYears(roic, wacc);
      const shared = { revenue: ttm.revenue, margin, matureMargin: mature?.value, flatYears, terminal, wacc, cash, debt: balance.debt, shares };
      Object.assign(assumptions, {
        wacc, roic: roic === null || Number.isFinite(roic) ? roic : null, fullGrowthYears: flatYears, cashMargin: margin, matureMargin: mature?.value ?? null,
      });
      const value = dcfPerShare({ ...shared, growth: growth.start });
      add('dcf', value, { id: 'dcf', growth: growth.start, value: value ?? 0 });
      if (value !== null) reverse = shared;
    }
  }

  /* -------------------------------------------------------------- multiples */
  if (category !== 'reit' && category !== 'unprofitable-growth' && normalEps !== null && normalEps > 0) {
    const own = ownMultiple(input, 'eps', C.pe);
    if (own !== null) add('own-pe', own * normalEps, { id: 'own-pe', multiple: own, now: ownPe });
    const sector = peerMedian(context.peers, input, (peer) => peer.pe);
    if (sector) add('sector-pe', sector.value * normalEps, { id: 'sector-pe', multiple: sector.value, count: sector.count, now: ownPe });
  }
  if (category === 'unprofitable-growth' && ttm.revenue !== null && shares && cash !== null && balance.debt !== null) {
    const sector = peerMedian(context.peers, input, (peer) => peer.evSales);
    if (sector) {
      add('sector-ev-sales', (sector.value * ttm.revenue + cash - balance.debt) / shares, { id: 'sector-ev-sales', multiple: sector.value, count: sector.count });
    }
  }
  if (category === 'reit') {
    const per = input.earnings.at(-1)?.affoPerShare ?? null;
    if (per !== null && per > 0) {
      assumptions.affoPerShare = per;
      const own = ownMultiple(input, 'affoPerShare', C.pAffo);
      if (own !== null) add('own-paffo', own * per, { id: 'own-paffo', multiple: own, now: price / per });
      const sector = peerMedian(context.peers, input, (peer) => peer.pAffo);
      if (sector) add('sector-paffo', sector.value * per, { id: 'sector-paffo', multiple: sector.value, count: sector.count, now: price / per });
    }
  }

  /* -------------------------------------------------------- residual income */
  const common = commonEquity({ ...balance, preferredDividends: ttm.preferredDividends });
  if (category === 'financial' && common !== null && shares && required !== null) {
    const returns = item.years.flatMap((year, index) => {
      const before = item.years[index - 1];
      const opening = before ? commonEquity(before) : null;
      const closing = commonEquity(year);
      const income = commonIncome(year);
      return income !== null && opening !== null && closing !== null && opening + closing > 0 ? [income / ((opening + closing) / 2)] : [];
    }).slice(-C.normal.years);
    const payouts = recent(item.years, (year) => {
      const income = commonIncome(year);
      return year.dividends === null || income === null || income <= 0 ? null : year.dividends / income;
    }, C.normal.years, C.normal.lookbackYears);
    const roe = returns.length >= C.normal.minYears ? median(returns) : null;
    const payout = payouts.length >= C.normal.minYears ? median(payouts) : null;
    if (roe !== null && payout !== null) {
      const bookPerShare = common / shares;
      Object.assign(assumptions, { roe, payout, bookPerShare });
      add('residual-income', residualIncomePerShare({ bookPerShare, roe, payout, costOfEquity: required }), { id: 'residual-income', roe, required, book: bookPerShare });
    }
  }

  /* ---------------------------------------------------------------- blend */
  const ids = [...values.keys()];
  const weights = ids.length ? weightsFor(category, ids, context.calibration) : null;
  const methods = ids.map((id): MethodResult => ({ id, value: values.get(id)!, weight: weights!.used.get(id)!, baseWeight: weights!.base.get(id)! }))
    .sort((a, b) => b.weight - a.weight);
  if (methods.length < C.minMethods) {
    const income = commonIncome(ttm);
    return unavailable(income !== null && income <= 0 ? 'losses' : 'not-enough-data', methods);
  }
  const amounts = methods.map((method) => method.value);
  if (Math.max(...amounts) > C.maxSpread * Math.min(...amounts)) return unavailable('methods-disagree', methods);

  const value = methods.reduce((sum, method) => sum + method.value * method.weight, 0);
  const chosen = methods.slice(0, 3).map((method) => reasons.get(method.id)!);
  const implied = reverse && impliedGrowth(reverse, price);
  const past = growth.five ?? growth.three;
  if (implied !== null && implied !== undefined) assumptions.impliedGrowth = implied;
  if (implied !== null && implied !== undefined && past !== null && Math.abs(implied - past) >= C.reverseDcf.tellingGap) {
    // Speaks in place of the method that counts least; it never enters the average.
    chosen.splice(-1, 1, { id: 'reverse-dcf', implied, past, years: growth.five !== null ? 5 : 3 });
  }
  return {
    status: 'available', value, price, date, modelVersion: MODEL_VERSION, statement, methods, assumptions,
    tunedWeights: weights!.tuned, reasons: chosen,
  };
}
