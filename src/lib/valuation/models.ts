import { VALUATION_CONFIG as C } from './config';

/**
 * The arithmetic of the fair-value model. Pure functions: numbers in, a number
 * or `null` out. `null` in means the figure is missing, and it always comes out
 * as `null` rather than as a guess.
 */

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function cagr(from: number | null, to: number | null, years: number): number | null {
  return from === null || to === null || from <= 0 || to <= 0 ? null : (to / from) ** (1 / years) - 1;
}

/** The share of profit taken as tax; the statutory rate when the accounts show a loss. */
export function effectiveTaxRate(tax: number | null, pretax: number | null): number {
  if (tax === null || pretax === null || pretax <= 0) return C.dcf.statutoryTax;
  return clamp(tax / pretax, 0, C.dcf.taxMax);
}

/** Cash the business makes for all its funders, with share-based pay as a cost. */
export function freeCashFlowToFirm(input: {
  operatingCashFlow: number | null; interest: number | null; taxRate: number; capex: number | null; sbc: number | null;
}): number | null {
  const { operatingCashFlow, interest, taxRate, capex, sbc } = input;
  if (operatingCashFlow === null || interest === null || capex === null || sbc === null) return null;
  return operatingCashFlow + interest * (1 - taxRate) - capex - sbc;
}

export function terminalGrowth(riskFree: number): number {
  return Math.min(C.dcf.terminalGrowthCap, riskFree);
}

export const costOfEquity = (riskFree: number, beta: number) => riskFree + beta * C.dcf.equityRiskPremium;

/** Slope of a share's monthly returns on the market's, kept inside the model's range. */
export function betaOf(share: ReadonlyMap<string, number>, market: ReadonlyMap<string, number>): number | null {
  const pairs = [...share].flatMap(([month, value]) => {
    const other = market.get(month);
    return other === undefined ? [] : [[value, other] as const];
  });
  if (pairs.length < C.beta.minMonths) return null;
  const meanShare = pairs.reduce((sum, [value]) => sum + value, 0) / pairs.length;
  const meanMarket = pairs.reduce((sum, [, value]) => sum + value, 0) / pairs.length;
  let covariance = 0;
  let variance = 0;
  for (const [value, other] of pairs) {
    covariance += (value - meanShare) * (other - meanMarket);
    variance += (other - meanMarket) ** 2;
  }
  return variance > 0 ? clamp(covariance / variance, C.beta.min, C.beta.max) : null;
}

export function weightedCostOfCapital(input: {
  riskFree: number; beta: number; marketCap: number; debt: number; interest: number | null; taxRate: number;
}): number {
  const { riskFree, beta, marketCap, debt, interest, taxRate } = input;
  const paid = debt > 0 && interest !== null ? interest / debt : riskFree;
  const borrowing = clamp(paid, riskFree + C.dcf.debtSpreadMin, riskFree + C.dcf.debtSpreadMax);
  const total = marketCap + debt;
  const wacc = (marketCap / total) * costOfEquity(riskFree, beta) + (debt / total) * borrowing * (1 - taxRate);
  return Math.max(wacc, terminalGrowth(riskFree) + C.dcf.minWaccSpread);
}

/** After-tax operating profit over the money tied up in the business. */
export function returnOnCapital(input: {
  operatingIncome: number | null; taxRate: number; equity: number | null; debt: number | null; cash: number | null;
}): number | null {
  const { operatingIncome, taxRate, equity, debt, cash } = input;
  if (operatingIncome === null || equity === null || debt === null || cash === null) return null;
  const profit = operatingIncome * (1 - taxRate);
  const capital = equity + debt - cash;
  // Customers and suppliers fund the whole business: any profit is a very high return.
  if (capital <= 0) return profit > 0 ? Number.POSITIVE_INFINITY : null;
  return profit / capital;
}

/** An unknown return earns no extra years of full growth. */
export function fullGrowthYears(roic: number | null, wacc: number): number {
  if (roic === null || roic - wacc < 0) return C.dcf.fullGrowthYears.negative;
  return roic - wacc > C.dcf.wideSpread ? C.dcf.fullGrowthYears.wide : C.dcf.fullGrowthYears.positive;
}

/** Growth for years 1–10: flat, then a straight line that reaches terminal in year 10. */
export function growthPath(start: number, flatYears: number, terminal: number): number[] {
  const { years } = C.dcf;
  return Array.from({ length: years }, (_, index) => {
    const year = index + 1;
    return year <= flatYears ? start : start + (terminal - start) * ((year - flatYears) / (years - flatYears));
  });
}

export interface DcfInput {
  revenue: number;
  /** Free cash flow to the firm per dollar of revenue today. */
  margin: number;
  /** Where that margin arrives in year 10; the same as `margin` for a settled business. */
  matureMargin?: number;
  growth: number;
  flatYears: number;
  terminal: number;
  wacc: number;
  cash: number;
  debt: number;
  shares: number;
}

/** Value per share, or `null` when the business is worth nothing to shareholders on these inputs. */
export function dcfPerShare(input: DcfInput): number | null {
  const { margin, matureMargin = margin, wacc, terminal } = input;
  if (!(input.shares > 0) || !(input.revenue > 0) || wacc <= terminal) return null;
  let revenue = input.revenue;
  let present = 0;
  let flow = 0;
  growthPath(input.growth, input.flatYears, terminal).forEach((growth, index) => {
    revenue *= 1 + growth;
    flow = revenue * (margin + (matureMargin - margin) * ((index + 1) / C.dcf.years));
    present += flow / (1 + wacc) ** (index + 1);
  });
  if (flow <= 0) return null;
  present += (flow * (1 + terminal)) / (wacc - terminal) / (1 + wacc) ** C.dcf.years;
  // Share-based pay is already a cost in the margin, so no future dilution is
  // taken off here, and no buyback is credited: today's count is used as it is.
  const value = (present + input.cash - input.debt) / input.shares;
  return value > 0 ? value : null;
}

/** The starting growth at which the DCF equals `price`. `null` outside the searched range. */
export function impliedGrowth(input: Omit<DcfInput, 'growth'>, price: number): number | null {
  const { min, max, tolerance, iterations } = C.reverseDcf;
  const gap = (growth: number) => (dcfPerShare({ ...input, growth }) ?? 0) - price;
  let low: number = min;
  let high: number = max;
  if (!(price > 0) || gap(low) > 0 || gap(high) < 0) return null;
  for (let step = 0; step < iterations && high - low > tolerance; step += 1) {
    const middle = (low + high) / 2;
    if (gap(middle) < 0) low = middle; else high = middle;
  }
  return (low + high) / 2;
}

/**
 * Book value plus ten years of profit above what shareholders require, with the
 * return on equity fading to that requirement by year ten.
 */
export function residualIncomePerShare(input: { bookPerShare: number; roe: number; payout: number; costOfEquity: number }): number | null {
  const { roe, costOfEquity: required } = input;
  if (!(input.bookPerShare > 0)) return null;
  const kept = 1 - clamp(input.payout, 0, C.residualIncome.payoutMax);
  let book = input.bookPerShare;
  let value = book;
  for (let year = 1; year <= C.residualIncome.years; year += 1) {
    const earned = roe + (required - roe) * ((year - 1) / (C.residualIncome.years - 1));
    value += ((earned - required) * book) / (1 + required) ** year;
    book *= 1 + earned * kept;
  }
  return value > 0 ? value : null;
}

/** Splits weights over the methods that produced a value, so they add up to 1. */
export function normalizeWeights<K extends string>(weights: ReadonlyMap<K, number>): Map<K, number> {
  const total = [...weights.values()].reduce((sum, value) => sum + value, 0);
  return new Map([...weights].map(([key, value]) => [key, total > 0 ? value / total : 1 / weights.size]));
}

/**
 * Starting weight ÷ past error. Errors are read against their own middle, so a
 * method with an ordinary error keeps its weight; the change is held to 0.5–2×.
 */
export function adjustWeights<K extends string>(base: ReadonlyMap<K, number>, errors: ReadonlyMap<K, number>): Map<K, number> {
  const known = [...base.keys()].map((key) => errors.get(key));
  if (known.some((error) => error === undefined || !(error > 0))) return normalizeWeights(base);
  const middle = median(known as number[])!;
  return normalizeWeights(new Map([...base].map(([key, weight]) => [
    key, weight * clamp(middle / errors.get(key)!, C.calibration.minAdjust, C.calibration.maxAdjust),
  ])));
}
