import { VALUATION_CONFIG as C } from './config';
import { commonEquity, normalRatio, revenueGrowth, yearlySwing, type CompanyInput } from './engine';
import { affo, commonIncome } from './facts';
import { clamp, median } from './models';
import { PROFILE_IDS } from './recipes';

/**
 * What the market pays today for figures like a company's.
 *
 * Funds compare multiples only after allowing for what justifies them: profit, book,
 * cash, growth, debt and risk. One regression over every company does that for all
 * multiples at once (Bhojraj and Lee 2002, Bartram and Grinblatt 2018). A good share
 * usually trades above such a figure, so it is read beside the share's usual gap.
 * Shown, not blended in: it only brought values nearer today's price, which is not
 * the same as nearer the truth. Measured in docs/fair-value-research.md.
 */
export interface Row { symbol: string; kind: string; sales: number; shares: number; price: number; factors: Array<number | null> }

/** Log of a figure per dollar of sales; a loss has none. */
const share = (value: number | null, sales: number) => value !== null && value > 0 ? clamp(Math.log(value / sales), -6, 3) : null;
const MONEY: ReadonlySet<string> = new Set(['bank', 'insurer', 'capital', 'property']);
/** Places in `factors` of profit, book and cash, which money and property businesses are priced on differently. */
const OWN_SLOPES = [0, 2, 4] as const;
/** Pulls every slope towards none, so a small kind of business cannot be fitted by itself. */
const RIDGE = 3;
/** A miss beyond this counts for less, so a few odd companies do not bend the rest. */
const TOLERATED = 0.6;
const MIN_ROWS = 200;

export function rowOf(input: CompanyInput): Row | null {
  const { ttm, balance, shares, years } = input.fundamentals;
  const sales = ttm.revenue;
  if (sales === null || sales <= 0 || !shares) return null;
  const income = commonIncome(ttm);
  const normal = normalRatio(years, (year) => {
    const profit = commonIncome(year);
    return profit === null || year.revenue === null || year.revenue <= 0 ? null : profit / year.revenue;
  }, false);
  const [before, last] = [years.at(-2)?.revenue ?? null, years.at(-1)?.revenue ?? null];
  const swing = yearlySwing(input.closes, input.date);
  return {
    symbol: input.symbol, kind: input.profile ?? 'none', sales, shares, price: input.price,
    factors: [
      share(income, sales),
      normal !== null && normal > 0 ? clamp(Math.log(normal), -6, 3) : null,
      share(commonEquity({ ...balance, preferredDividends: ttm.preferredDividends }), sales),
      ttm.operatingIncome === null || ttm.depreciation === null ? null : share(ttm.operatingIncome + ttm.depreciation, sales),
      share(affo(ttm), sales),
      revenueGrowth(years).start,
      before !== null && before > 0 && last !== null && last > 0 ? clamp(last / before - 1, -0.4, 0.8) : null,
      balance.debt === null || balance.cash === null ? null : clamp((balance.debt - balance.cash - (balance.securities ?? 0)) / sales, -3, 8),
      Math.log(sales),
      swing === null ? null : clamp(swing, 0.1, 1.2),
      ttm.operatingIncome === null ? null : clamp(ttm.operatingIncome / sales, -1, 0.7),
      income !== null && income <= 0 ? 1 : 0,
    ],
  };
}

/** Inverse of a symmetric positive matrix. */
function invert(matrix: number[][]): number[][] {
  const size = matrix.length;
  const work = matrix.map((row, at) => [...row, ...Array.from({ length: size }, (_, column) => Number(at === column))]);
  for (let at = 0; at < size; at += 1) {
    let pivot = at;
    for (let row = at + 1; row < size; row += 1) if (Math.abs(work[row]![at]!) > Math.abs(work[pivot]![at]!)) pivot = row;
    [work[at], work[pivot]] = [work[pivot]!, work[at]!];
    const lead = work[at]!;
    const by = lead[at]!;
    for (let column = at; column < 2 * size; column += 1) lead[column]! /= by;
    work.forEach((row, index) => {
      const times = row[at]!;
      if (index === at || times === 0) return;
      for (let column = at; column < 2 * size; column += 1) row[column]! -= times * lead[column]!;
    });
  }
  return work.map((row) => row.slice(size));
}

/** Per share, what the market would pay for each company's figures. Its own price has no say in its answer. */
export function marketValues(rows: readonly Row[]): Map<string, number> {
  if (rows.length < MIN_ROWS) return new Map();
  const known = rows[0]!.factors.map((_, at) => {
    const values = rows.flatMap((row) => row.factors[at] ?? []);
    const mean = values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
    const spread = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length || 1)) || 1;
    return { mean, spread, gaps: values.length < rows.length };
  });
  const design = rows.map((row) => {
    const scaled = row.factors.map((value, at) => value === null ? 0 : (value - known[at]!.mean) / known[at]!.spread);
    const money = MONEY.has(row.kind) ? 1 : 0;
    return [
      1, ...scaled, ...known.flatMap(({ gaps }, at) => gaps ? [Number(row.factors[at] === null)] : []),
      money, ...OWN_SLOPES.map((at) => money * scaled[at]!), ...PROFILE_IDS.map((id) => Number(row.kind === id)),
    ];
  });
  const target = rows.map((row) => Math.log((row.price * row.shares) / row.sales));
  const size = design[0]!.length;
  /** Each company's figure as fitted on all the others. */
  const fit = (weights: readonly number[]) => {
    const square = Array.from({ length: size }, (_, at) => Array.from({ length: size }, (_, column) => at === column && at > 0 ? RIDGE : 0));
    const side = new Array<number>(size).fill(0);
    design.forEach((line, index) => line.forEach((value, at) => {
      const weighted = value * weights[index]!;
      if (weighted === 0) return;
      side[at]! += weighted * target[index]!;
      line.forEach((other, column) => { square[at]![column]! += weighted * other; });
    }));
    const inverse = invert(square);
    const slopes = inverse.map((row) => row.reduce((sum, value, at) => sum + value * side[at]!, 0));
    return design.map((line, index) => {
      const fitted = line.reduce((sum, value, at) => sum + value * slopes[at]!, 0);
      const own = weights[index]! * line.reduce((sum, value, at) => value === 0 ? sum : sum + value * inverse[at]!.reduce((part, cell, column) => part + cell * line[column]!, 0), 0);
      return target[index]! - (target[index]! - fitted) / (1 - own);
    });
  };
  const first = fit(rows.map(() => 1));
  const settled = fit(first.map((value, at) => Math.min(1, TOLERATED / Math.abs(target[at]! - value))));
  return new Map(settled.flatMap((value, at) => {
    const perShare = (Math.exp(value) * rows[at]!.sales) / rows[at]!.shares;
    return Number.isFinite(perShare) && perShare > 0 ? [[rows[at]!.symbol, perShare] as const] : [];
  }));
}

/** The share's usual gap to such a figure, from past quarter ends (logs, oldest first). */
export function usualPremium(past: readonly (number | null)[]): number | null {
  const known = past.slice(-C.relative.quarters).filter((value): value is number => value !== null);
  return known.length >= C.relative.minQuarters ? median(known) : null;
}

/** For the card: the market's figure and how far above it the share usually trades, both as plain numbers. */
export function goingRates(market: ReadonlyMap<string, number>, past: (symbol: string) => readonly (number | null)[]): Map<string, { value: number; usual: number }> {
  return new Map([...market].flatMap(([symbol, value]) => {
    const premium = usualPremium(past(symbol));
    return premium === null ? [] : [[symbol, { value, usual: Math.exp(premium) - 1 }] as const];
  }));
}
