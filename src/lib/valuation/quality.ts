import { VALUATION_CONFIG as C } from './config';
import { commonEquity, normalRatio, revenueGrowth, type CompanyInput } from './engine';
import { commonIncome } from './facts';
import { effectiveTaxRate, median, returnOnCapital } from './models';
import type { ProfileId } from './recipes';
import type { Quality, QualityId, ValuationResult } from './types';

/** Kinds whose debt and deposits are their stock in trade, so only the return on their own money compares. */
const MONEY: ReadonlySet<ProfileId> = new Set(['bank', 'insurer', 'capital']);

function measures({ fundamentals: { ttm, balance, years }, profile }: CompanyInput): Partial<Record<QualityId, number>> {
  const income = commonIncome(ttm);
  const common = commonEquity({ ...balance, preferredDividends: ttm.preferredDividends });
  const cash = balance.cash === null ? null : balance.cash + (balance.securities ?? 0);
  const margin = normalRatio(years, (year) => {
    const profit = commonIncome(year);
    return profit === null || year.revenue === null || year.revenue <= 0 ? null : profit / year.revenue;
  }, false);
  const growth = revenueGrowth(years);
  const profit = ttm.operatingIncome === null || ttm.depreciation === null ? null : ttm.operatingIncome + ttm.depreciation;
  const money = profile && MONEY.has(profile);
  const found: Record<QualityId, number | null> = {
    roe: money && income !== null && common !== null && common > 0 ? income / common : null,
    roic: money || profile === 'property' ? null : returnOnCapital({ operatingIncome: ttm.operatingIncome, taxRate: effectiveTaxRate(ttm.tax, ttm.pretax), equity: balance.equity, debt: balance.debt, cash }),
    margin: money ? null : margin,
    growth: growth.three ?? growth.five,
    debt: money || profit === null || profit <= 0 || balance.debt === null || cash === null ? null : (balance.debt - cash) / profit,
  };
  // An endless return means no capital is tied up: true, but not a figure to print.
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null && Number.isFinite(value)));
}

/**
 * How each business compares with others of its kind, the way a fund reads quality
 * apart from price. Facts to read beside the range; the range does not use them.
 */
export function qualityOf(inputs: readonly CompanyInput[]): Map<string, Quality> {
  const kinds = new Map<ProfileId, Array<{ input: CompanyInput; own: Partial<Record<QualityId, number>> }>>();
  for (const input of inputs) {
    if (input.profile) kinds.set(input.profile, [...kinds.get(input.profile) ?? [], { input, own: measures(input) }]);
  }
  const found = new Map<string, Quality>();
  for (const [kind, group] of kinds) {
    for (const { input, own } of group) {
      const items = (Object.keys(own) as QualityId[]).flatMap((id): Quality['items'] => {
        const others = new Map(group.flatMap((peer) => peer.input.cik !== input.cik && peer.own[id] !== undefined ? [[peer.input.cik, peer.own[id]!] as const] : []));
        if (others.size < C.quality.minPeers) return [];
        const value = own[id]!;
        const under = [...others.values()].filter((other) => other < value).length / others.size;
        return [{ id, value, middle: median([...others.values()])!, place: under >= 2 / 3 ? 'high' : under <= 1 / 3 ? 'low' : 'middle' }];
      });
      if (items.length) found.set(input.symbol, { kind, companies: group.length, items });
    }
  }
  return found;
}

/** How far the prices of a whole kind of business stand from its values: the middle of price over value, less one. */
export function groupGaps(results: ReadonlyMap<ProfileId, readonly ValuationResult[]>): Map<ProfileId, number> {
  return new Map([...results].flatMap(([kind, items]) => {
    const gaps = items.flatMap((item) => item.status === 'available' && item.band ? [item.price / item.value - 1] : []);
    return gaps.length >= C.quality.minPeers ? [[kind, median(gaps)!] as const] : [];
  }));
}
