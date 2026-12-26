import { days } from '@/src/lib/financials/companyfacts';
import { MODEL_VERSION, VALUATION_CONFIG as C, type Category, type MethodId } from './config';
import { commonIncome, knownBefore, type EarningsPoint, type FiscalYear, type Flows, type Fundamentals } from './facts';
import {
  adjustWeights, betaOf, cagr, clamp, costOfEquity, dcfPerShare, effectiveTaxRate, freeCashFlowToFirm, fullGrowthYears, impliedGrowth,
  median, normalizeWeights, residualIncomePerShare, returnOnCapital, terminalGrowth, weightedCostOfCapital, type DcfInput,
} from './models';
import { KEPT_FORMULA, type ProfileId, type Recipe } from './recipes';
import type { BandKind, Assumptions, MarketFigures, MethodResult, Reason, RoughReason, UnavailableReason, ValuationResult } from './types';

/** A month's last close, on today's split basis. Oldest first. */
export interface MonthlyClose { date: string; close: number }

/** One company as its industry sees it on the valuation day. */
export interface PeerPoint {
  symbol: string;
  cik: string;
  sic: string;
  profile?: ProfileId | null;
  evEbitda?: number | null;
  pe: number | null;
  evSales: number | null;
  pAffo: number | null;
  ps: number | null;
  pb: number | null;
  /** Normal free-cash-flow margin, for what a young business may grow into. */
  margin: number | null;
}

export interface CompanyInput {
  symbol: string;
  cik: string;
  sic: string;
  /** `null` or absent: valued by industry code, as before profiles existed. */
  profile?: ProfileId | null;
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
  /** Per kind of figure: the middle miss, over the square root of the share's yearly swing. */
  band?: { width: Partial<Record<BandKind, number>> };
  useTuned: boolean;
  errors: Partial<Record<Category | ProfileId, Partial<Record<MethodId, { error: number; samples: number }>>>>;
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
/** Profit before interest, tax, depreciation and amortisation. */
const ebitda = (year: Flows): number | null => year.operatingIncome === null || year.depreciation === null ? null : year.operatingIncome + year.depreciation;
const ebitdaMargin = (year: Flows): number | null => {
  const profit = ebitda(year);
  return profit === null || year.revenue === null || year.revenue <= 0 ? null : profit / year.revenue;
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

/** Yearly swing of the share price, from its monthly moves. */
export function yearlySwing(closes: readonly MonthlyClose[], before: string): number | null {
  const known = closes.filter((item) => item.date <= before && item.close > 0).slice(-C.band.months - 1);
  const moves = known.slice(1).map((item, index) => Math.log(item.close / known[index]!.close));
  if (moves.length < C.band.minMonths) return null;
  const mean = moves.reduce((sum, move) => sum + move, 0) / moves.length;
  const swing = Math.sqrt(moves.reduce((sum, move) => sum + (move - mean) ** 2, 0) / (moves.length - 1) * 12);
  return swing > 0 ? swing : null;
}

/** `null` where no band is given: the figure itself is not to be relied on. */
export function bandKind(rough: readonly RoughReason[]): BandKind | null {
  if (rough.includes('far') || rough.includes('foreign')) return null;
  if (rough.some((reason) => reason === 'all-methods' || reason === 'one-method' || reason === 'stand-in')) return 'pooled';
  return rough.includes('wide') ? 'wide' : 'firm';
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

/** The middle of the last few fiscal years' multiples, each at the first month-end after the report was out. */
export function ownYearlyMultiple(
  input: Pick<CompanyInput, 'closes' | 'date' | 'fundamentals'>, read: (year: FiscalYear) => number | null,
  /** What lenders hold on top of the shares; `null` leaves the year out. */
  netDebt: (year: FiscalYear) => number | null = () => 0,
): number | null {
  const now = input.fundamentals.shares;
  const values = input.fundamentals.years.slice(-C.yearly.years).flatMap((year) => {
    const total = read(year);
    // A count in other units than today's is not comparable with it.
    if (total === null || total <= 0 || !year.shares || !now || year.shares / now > 10 || now / year.shares > 10) return [];
    const close = input.closes.find((item) => item.date <= input.date && days(year.end, item.date) >= C.yearly.reportedAfterDays);
    if (!close || days(year.end, close.date) > C.yearly.reportedAfterDays + C.yearly.priceWithinDays) return [];
    const owed = netDebt(year);
    const multiple = owed === null ? null : (close.close * year.shares + owed) / total;
    return multiple !== null && multiple > 0 && multiple <= C.yearly.max ? [multiple] : [];
  });
  return values.length >= C.yearly.minYears ? median(values) : null;
}

const netDebtOf = (item: { cash: number | null; securities: number | null; debt: number | null }) =>
  item.debt === null || item.cash === null ? null : item.debt - item.cash - (item.securities ?? 0);
const cashOf = (item: Fundamentals) => item.balance.cash === null ? null : item.balance.cash + (item.balance.securities ?? 0);
const multipleOf = (price: number, per: number | null | undefined, max: number) =>
  per !== null && per !== undefined && per > 0 && price / per <= max ? price / per : null;

export function peerPoint(input: Omit<CompanyInput, 'closes'>): PeerPoint {
  const { fundamentals: item, price } = input;
  const latest = input.earnings.at(-1);
  const cash = cashOf(item);
  const sales = item.ttm.revenue;
  const common = commonEquity({ ...item.balance, preferredDividends: item.ttm.preferredDividends });
  const profit = ebitda(item.ttm);
  const enterprise = item.shares && netDebtOf(item.balance) !== null ? price * item.shares + netDebtOf(item.balance)! : null;
  const evEbitda = enterprise !== null && enterprise > 0 && profit !== null && profit > 0 ? enterprise / profit : null;
  const evSales = item.shares && cash !== null && item.balance.debt !== null && sales !== null && sales > 0
    ? (price * item.shares + item.balance.debt - cash) / sales : null;
  return {
    symbol: input.symbol, cik: input.cik, sic: input.sic, profile: input.profile ?? null,
    evEbitda: evEbitda !== null && evEbitda <= C.evEbitda.max ? evEbitda : null,
    pe: multipleOf(price, latest?.eps, C.pe.max),
    pAffo: multipleOf(price, latest?.affoPerShare, C.pAffo.max),
    evSales: evSales !== null && evSales > 0 && evSales <= C.evSales.max ? evSales : null,
    ps: multipleOf(price, item.shares && sales !== null ? sales / item.shares : null, C.yearly.max),
    pb: multipleOf(price, item.shares && common !== null ? common / item.shares : null, C.yearly.max),
    margin: normalRatio(item.years, flowMargin, isCyclical(input.sic, item.years)),
  };
}

/** The middle of the closest group with enough companies. Never includes the company itself. */
export function peerMedian(
  peers: readonly PeerPoint[],
  self: Pick<CompanyInput, 'cik' | 'sic' | 'profile'>,
  read: (peer: PeerPoint) => number | null,
  /** With `wholeMarket`, every company stands in when no industry group is large enough. */
  wholeMarket = false,
): { value: number; count: number; sic: string } | null {
  const groups = [
    // The same kind of business in the same industry, then the same kind of business.
    ...(self.profile ? [4, 3, 0].map((digits) => ({ sic: self.sic.slice(0, digits), profile: self.profile })) : []),
    ...(wholeMarket ? [...C.peers.sicDigits, 0] : C.peers.sicDigits).map((digits) => ({ sic: self.sic.slice(0, digits), profile: null })),
  ];
  for (const group of groups) {
    // Two share classes of one company are one opinion.
    const values = new Map<string, number>();
    for (const peer of peers) {
      const value = peer.cik === self.cik || !peer.sic.startsWith(group.sic) || (group.profile && peer.profile !== group.profile) ? null : read(peer);
      if (value !== null && !values.has(peer.cik)) values.set(peer.cik, value);
    }
    if (values.size >= C.peers.min) return { value: median([...values.values()])!, count: values.size, sic: group.sic || (group.profile ?? '') };
  }
  return null;
}

const broad = (group: { sic: string }) => group.sic === '' ? { broad: true } : {};
/** Kinds of company that are priced on their profit. */
const EARNS: Partial<Record<Category, true>> = { 'fast-growth': true, steady: true, cyclical: true, financial: true };

export function weightsFor(
  category: Category, available: readonly MethodId[], calibration: Calibration, chosen?: { id: ProfileId; recipe: Recipe } | null,
): { base: Map<MethodId, number>; used: Map<MethodId, number>; tuned: boolean } {
  const start: Partial<Record<MethodId, number>> = { ...C.backupWeights, ...(chosen?.recipe.weights ?? C.weights[category]) };
  const base = normalizeWeights(new Map(available.map((id) => [id, start[id]!] as const)));
  const past = calibration.errors[chosen?.id ?? category] ?? {};
  const enough = calibration.useTuned && available.every((id) => (past[id]?.samples ?? 0) >= C.calibration.minSamples);
  return enough
    ? { base, used: adjustWeights(base, new Map(available.map((id) => [id, past[id]!.error] as const))), tuned: true }
    : { base, used: base, tuned: false };
}

/**
 * One figure from several methods. Methods near each other are averaged. Far apart,
 * one extreme would drag the average, so the share's own past multiples decide: on
 * past data they were closest to later prices. The exception is an own-past value far
 * over the price, where the weighted middle of all methods was closer. Each rule
 * gives way to the next gradually (`handOver`). Measured in docs/fair-value.md.
 */
/** 0 up to the first ratio, 1 from the second, in between by the log. */
const ramp = (ratio: number, [from, to]: readonly [number, number]) => clamp(Math.log(ratio / from) / Math.log(to / from), 0, 1);
const between = (from: number, to: number, share: number) => Math.exp((1 - share) * Math.log(from) + share * Math.log(to));

export function blendMethods(methods: readonly Pick<MethodResult, 'id' | 'value' | 'weight'>[], price: number): { value: number; wide: boolean } {
  const sorted = [...methods].sort((a, b) => a.value - b.value);
  const spread = sorted.at(-1)!.value / sorted[0]!.value;
  const wide = spread > C.maxSpread;
  const average = (items: typeof methods) =>
    items.reduce((sum, item) => sum + item.value * item.weight, 0) / items.reduce((sum, item) => sum + item.weight, 0);
  const apart = ramp(spread, C.handOver.spread);
  if (apart === 0) return { value: average(methods), wide };
  let reached = 0;
  const middle = (sorted.find((method) => (reached += method.weight) >= 0.5 - 1e-9) ?? sorted.at(-1)!).value;
  const own = methods.filter((method) => method.id.startsWith('own-'));
  const decided = own.length ? between(average(own), middle, ramp(average(own) / price, C.handOver.past)) : middle;
  return { value: between(average(methods), decided, apart), wide };
}

/**
 * The published number and how much each method counted for in it.
 *
 * `main` are the methods for this kind of business, with their weights; `others` is
 * every further method that could be worked out. Far from the price, a recipe is more
 * often wrong than the market, and so is a single answer (`few`): the middle of
 * everything was closer in both, so it takes over as the recipe strays.
 */
export function settle({ main, others, few, price }: {
  main: readonly Pick<MethodResult, 'id' | 'value' | 'weight'>[];
  others: readonly Pick<MethodResult, 'id' | 'value'>[];
  few: boolean; price: number;
}): { value: number; wide: boolean; pooled: boolean; weights: Map<MethodId, number> } {
  const first = main.length ? blendMethods(main, price) : null;
  const all = [...main, ...others];
  const astray = first === null || few ? 1 : others.length ? ramp(Math.max(first.value / price, price / first.value), C.handOver.stray) : 0;
  const middle = median(all.map((method) => method.value))!;
  const value = first === null || astray === 1 ? middle : between(first.value, middle, astray);
  const weights = new Map<MethodId, number>(all.map(({ id }) => [id, astray / all.length]));
  for (const { id, weight } of main) weights.set(id, weights.get(id)! + (1 - astray) * weight);
  const spread = Math.max(...all.map((method) => method.value)) / Math.min(...all.map((method) => method.value));
  const pooled = astray === 1;
  return { value, wide: pooled ? spread > C.maxSpread : first!.wide, pooled, weights };
}

/** The path through the formulas for a company of a known kind. Its weights come from the recipe. */
function categoryFor(chosen: { id: ProfileId; recipe: Recipe }, byCode: Category, item: Fundamentals): Category {
  const { weights, cycle } = chosen.recipe;
  if ('own-paffo' in weights) return 'reit';
  if ('residual-income' in weights) return 'financial';
  if (byCode === 'unprofitable-growth') return byCode;
  if (cycle) return 'cyclical';
  const growth = revenueGrowth(item.years).start;
  return growth !== null && growth >= C.category.fastGrowth ? 'fast-growth' : 'steady';
}

const isFar = (value: number, price: number) => value > C.farFromPrice * price || value * C.farFromPrice < price;

export function valueCompany(input: CompanyInput, context: {
  peers: readonly PeerPoint[];
  market: readonly MonthlyClose[];
  riskFree: number;
  calibration: Calibration;
  /** How each kind of business is valued. A kind left out is valued by industry code. */
  recipes?: Partial<Record<ProfileId, Recipe>>;
  /** Also list the methods that ended up not counting. For the backtest. */
  listAll?: boolean;
}): ValuationResult {
  const { fundamentals: item, price, date } = input;
  const statement = { periodEnd: item.periodEnd, filedAt: item.filedAt, form: item.form };
  let category: Category | null = null;
  const unavailable = (reason: UnavailableReason, methods: MethodResult[] = []): ValuationResult =>
    ({ status: 'unavailable', reason, category, modelVersion: MODEL_VERSION, date, price, statement, methods });
  if (inRanges(input.sic, C.category.shellSic)) return unavailable('no-statements');
  const age = days(item.periodEnd, date);
  if (age > C.maxStaleDays) return unavailable('old-statements');

  const recipe = input.profile ? context.recipes?.[input.profile] : undefined;
  const chosen = recipe ? { id: input.profile!, recipe } : null;
  category = classify(input.sic, item);
  if (chosen) category = categoryFor(chosen, category, item);
  const profile = chosen?.id ?? (input.profile && KEPT_FORMULA[input.profile] === category ? input.profile : undefined);
  const cyclical = category === 'cyclical' || recipe?.cycle === true;
  const growth = revenueGrowth(item.years);
  const { ttm, balance, shares } = item;
  const cash = cashOf(item);
  const terminal = terminalGrowth(context.riskFree);
  const beta = betaOf(monthlyReturns(input.closes, date), monthlyReturns(context.market, date));
  const required = beta === null ? null : costOfEquity(context.riskFree, beta);
  const netIncomeMargin = normalRatio(item.years, netMargin, cyclical);
  const normalEps = netIncomeMargin !== null && ttm.revenue !== null && shares ? (ttm.revenue * netIncomeMargin) / shares : null;
  const ownPe = multipleOf(price, input.earnings.at(-1)?.eps, Number.POSITIVE_INFINITY);
  let standIn = false;
  const values = new Map<MethodId, number>();
  /** Every answer, the recipe's and the others', for when the recipe strays. */
  const every = new Map<MethodId, number>();
  const reasons = new Map<MethodId, Reason>();
  const assumptions: Assumptions = {
    category, ...(profile ? { profile } : {}), riskFree: context.riskFree, beta, costOfEquity: required, terminalGrowth: terminal,
    growthStart: growth.start, growth3: growth.three, growth5: growth.five,
    netMargin: netIncomeMargin, normalEps, shares, cash, debt: balance.debt, revenue: ttm.revenue,
  };
  const add = (id: MethodId, value: number | null, reason: Reason) => {
    if (value === null || !Number.isFinite(value) || value <= 0) return;
    every.set(id, value);
    if (standIn || !recipe || id in recipe.weights) values.set(id, value);
    reasons.set(id, reason);
  };

  /* --------------------------------------------------- discounted cash flow */
  let reverse: Omit<DcfInput, 'growth'> | null = null;
  if (category === 'fast-growth' || category === 'steady' || category === 'cyclical' || category === 'unprofitable-growth') {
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
  if ((recipe || category === 'unprofitable-growth') && ttm.revenue !== null && shares && cash !== null && balance.debt !== null) {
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
  if (recipe && shares) {
    const own = (id: 'own-ps' | 'own-pb', total: number | null, read: (year: FiscalYear) => number | null) => {
      if (total === null || total <= 0) return;
      const multiple = ownYearlyMultiple(input, read);
      if (multiple !== null) add(id, (multiple * total) / shares, { id, multiple, now: (price * shares) / total });
    };
    own('own-ps', ttm.revenue, (year) => year.revenue);
    own('own-pb', common, commonEquity);
    if (common !== null && common > 0) {
      const sector = peerMedian(context.peers, input, (peer) => peer.pb);
      if (sector) add('sector-pb', (sector.value * common) / shares, { id: 'sector-pb', multiple: sector.value, count: sector.count });
    }
    const margin = normalRatio(item.years, ebitdaMargin, cyclical);
    const owed = netDebtOf(balance);
    if (margin !== null && margin > 0 && ttm.revenue !== null && owed !== null) {
      const profit = margin * ttm.revenue;
      const latest = ebitda(ttm);
      assumptions.ebitdaMargin = margin;
      const multiple = ownYearlyMultiple(input, ebitda, netDebtOf);
      const now = latest !== null && latest > 0 ? (price * shares + owed) / latest : null;
      if (multiple !== null) add('own-ev-ebitda', (multiple * profit - owed) / shares, { id: 'own-ev-ebitda', multiple, now });
      const sector = peerMedian(context.peers, input, (peer) => peer.evEbitda ?? null);
      if (sector) add('sector-ev-ebitda', (sector.value * profit - owed) / shares, { id: 'sector-ev-ebitda', multiple: sector.value, count: sector.count });
    }
  }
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

  /* ------------------------------------------------------ the recipe checked */
  const own = new Set(values.keys());
  const checked = chosen !== null && every.size > values.size;
  const few = checked && own.size < C.minMethods;
  if (few) for (const [id, value] of every) values.set(id, value);

  /* ------------------------------------------------------------- stand-ins */
  // Each step runs only while there are fewer than two answers.
  const short = () => values.size < C.minMethods;
  const before = values.size;
  standIn = true;
  const lastEps = input.earnings.at(-1)?.eps ?? null;
  if (short() && category in EARNS && !values.has('own-pe') && !values.has('sector-pe') && lastEps !== null && lastEps > 0) {
    const own = ownMultiple(input, 'eps', C.pe);
    if (own !== null) add('own-pe', own * lastEps, { id: 'own-pe', multiple: own, now: ownPe });
    const sector = peerMedian(context.peers, input, (peer) => peer.pe, true);
    if (sector) add('sector-pe', sector.value * lastEps, { id: 'sector-pe', multiple: sector.value, count: sector.count, now: ownPe, ...broad(sector) });
  }
  const perShare = (id: 'ps' | 'pb', total: number | null, read: (year: FiscalYear) => number | null) => {
    if (!short() || total === null || total <= 0 || !shares) return;
    const per = total / shares;
    const own = ownYearlyMultiple(input, read);
    if (own !== null) add(`own-${id}`, own * per, { id: `own-${id}`, multiple: own, now: price / per });
    if (id === 'ps' && cash !== null && balance.debt !== null) {
      // With debt known, sales are compared through EV/Sales: a plain P/S would
      // hand shareholders what belongs to lenders.
      const enterprise = values.has('sector-ev-sales') ? null : peerMedian(context.peers, input, (peer) => peer.evSales, true);
      if (enterprise) {
        add('sector-ev-sales', (enterprise.value * total + cash - balance.debt) / shares, { id: 'sector-ev-sales', multiple: enterprise.value, count: enterprise.count, ...broad(enterprise) });
      }
      return;
    }
    const sector = peerMedian(context.peers, input, (peer) => peer[id], true);
    if (sector) add(`sector-${id}`, sector.value * per, { id: `sector-${id}`, multiple: sector.value, count: sector.count, ...broad(sector) });
  };
  const bySales = () => perShare('ps', ttm.revenue, (year) => year.revenue);
  const byBook = () => perShare('pb', common, commonEquity);
  // Money and buildings are measured by their book; everything else by its sales first.
  for (const step of category === 'financial' || category === 'reit' ? [byBook, bySales] : [bySales, byBook]) step();
  const stoodIn = values.size > before;

  /* ---------------------------------------------------------------- blend */
  if (values.size === 0) {
    const income = commonIncome(ttm);
    return unavailable(income !== null && income <= 0 ? 'losses' : 'not-enough-data');
  }
  const mainIds = [...values.keys()].filter((id) => !few || own.has(id));
  const weights = mainIds.length ? weightsFor(category, mainIds, context.calibration, chosen) : null;
  const main = mainIds.map((id) => ({ id, value: values.get(id)!, weight: weights!.used.get(id)! }));
  const others = [...new Map([...every, ...values])].filter(([id]) => !mainIds.includes(id)).map(([id, value]) => ({ id, value }));
  const settled = settle({ main, others, few, price });
  const { value, wide, pooled } = settled;
  const amount = new Map([...every, ...values]);
  const methods = [...settled.weights].filter(([, weight]) => context.listAll || weight > 0.005)
    .map(([id, weight]): MethodResult => ({ id, value: amount.get(id)!, weight, baseWeight: weights?.base.get(id) ?? weight }))
    .sort((a, b) => b.weight - a.weight);
  const rough: RoughReason[] = [
    ...(pooled ? ['all-methods' as const] : []),
    ...(few ? ['few-main' as const] : []),
    ...(isFar(value, price) ? ['far' as const] : []),
    ...(wide ? ['wide' as const] : []),
    ...(every.size + (stoodIn ? 1 : 0) < C.minMethods ? ['one-method' as const] : []),
    ...(stoodIn ? ['stand-in' as const] : []),
    ...(age > C.staleDays ? ['old-statements' as const] : []),
  ];
  if (pooled) methods.sort((a, b) => Math.abs(Math.log(a.value / value)) - Math.abs(Math.log(b.value / value)));
  const told = methods.slice(0, 3).map((method) => reasons.get(method.id)!);
  const implied = reverse && impliedGrowth(reverse, price);
  const past = growth.five ?? growth.three;
  if (implied !== null && implied !== undefined) assumptions.impliedGrowth = implied;
  if (implied !== null && implied !== undefined && past !== null) {
    // What the price takes for granted. It never enters the average.
    told.push({ id: 'reverse-dcf', implied, past, years: growth.five !== null ? 5 : 3 });
  }
  const kind = bandKind(rough);
  const swing = yearlySwing(input.closes, date);
  const width = kind && swing !== null ? context.calibration.band?.width[kind] : undefined;
  const reach = width ? Math.exp(width * Math.sqrt(swing!)) : null;
  return {
    status: 'available', value, price, date, modelVersion: MODEL_VERSION, statement, methods, assumptions,
    ...(reach ? { band: { low: value / reach, high: value * reach } } : {}),
    tunedWeights: weights?.tuned ?? false, reasons: told, rough,
  };
}

/**
 * A company with no accounts we can read, mostly foreign ones listed in New York:
 * its last twelve months of profit and sales at what similar US companies trade at.
 */
export function valueFromFigures(input: Pick<CompanyInput, 'symbol' | 'cik' | 'sic' | 'price' | 'date' | 'profile'> & {
  figures: MarketFigures; refusal: UnavailableReason;
}, context: { peers: readonly PeerPoint[]; riskFree: number }): ValuationResult {
  const { figures, price, date } = input;
  const statement = figures.periodEnd === null ? null : { periodEnd: figures.periodEnd, filedAt: null, form: null };
  const refuse = (reason: UnavailableReason): ValuationResult =>
    ({ status: 'unavailable', reason, category: null, modelVersion: MODEL_VERSION, date, price, statement, methods: [] });
  if (inRanges(input.sic, C.category.shellSic) || !statement) return refuse(input.refusal);
  if (days(statement.periodEnd, date) > C.maxStaleDays) return refuse('old-statements');
  const found: Array<{ value: number; weight: number; reason: Reason & { id: MethodId } }> = [];
  const compare = (id: 'sector-pe' | 'sector-ps', per: number | null, read: (peer: PeerPoint) => number | null) => {
    const sector = per !== null && per > 0 ? peerMedian(context.peers, input, read, true) : null;
    if (!sector) return;
    const shared = { multiple: sector.value, count: sector.count, ...broad(sector) };
    found.push({
      value: sector.value * per!, weight: id === 'sector-pe' ? C.weights.steady['sector-pe'] : C.backupWeights['sector-ps'],
      reason: id === 'sector-pe' ? { id, ...shared, now: price / per! } : { id, ...shared },
    });
  };
  compare('sector-pe', figures.eps, (peer) => peer.pe);
  // A bank's sales are mostly interest, which says little about its worth.
  if (!inRanges(input.sic, C.category.financialSic)) {
    compare('sector-ps', figures.revenue !== null && figures.shares ? figures.revenue / figures.shares : null, (peer) => peer.ps);
  }
  if (found.length === 0) return refuse(figures.eps !== null && figures.eps <= 0 ? 'losses' : input.refusal);
  const total = found.reduce((sum, item) => sum + item.weight, 0);
  const methods = found.map(({ reason, value, weight }): MethodResult => ({ id: reason.id, value, weight: weight / total, baseWeight: weight / total }));
  const { value, wide } = blendMethods(methods, price);
  return {
    status: 'available', value, price, date, modelVersion: MODEL_VERSION, statement, methods, tunedWeights: false,
    reasons: found.map((item) => item.reason),
    // Said to be foreign only where the filings showed it.
    rough: [input.refusal === 'no-statements' ? 'stand-in' : 'foreign', ...(isFar(value, price) ? ['far' as const] : []), ...(wide ? ['wide' as const] : []), ...(methods.length < C.minMethods ? ['one-method' as const] : [])],
    assumptions: {
      category: null, riskFree: context.riskFree, beta: null, costOfEquity: null, terminalGrowth: terminalGrowth(context.riskFree),
      growthStart: null, growth3: null, growth5: null, netMargin: null, normalEps: figures.eps, shares: figures.shares, cash: null, debt: null, revenue: figures.revenue,
    },
  };
}
