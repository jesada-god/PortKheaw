import { fixed, fixedMultiply, fixedPercent, fixedToNumber } from '../money/fixed';
import { growthPercent } from './growth';
import type { MarketPriceInput, PortfolioSummary } from './types';

export interface LiveHoldingPrice {
  price: number;
  prevClose: number;
}

/** The page's price inputs with the ones that have moved since put in. */
export function withLiveInputs(
  inputs: Record<string, MarketPriceInput>,
  live: ReadonlyMap<string, LiveHoldingPrice & { asOf: string | null }>,
): Record<string, MarketPriceInput> {
  if (live.size === 0) return inputs;
  return Object.fromEntries(Object.entries(inputs).map(([symbol, input]) => {
    const now = live.get(symbol);
    return [symbol, now
      ? { ...input, price: now.price, previousClose: now.prevClose, cached: false, stale: false, asOf: now.asOf ?? input.asOf }
      : input];
  }));
}

/**
 * A finished summary at newer prices, for a page that has the totals and not the
 * ledger behind them. Every figure moves by exactly what its holdings moved, so
 * it lands on the number `calculatePortfolio` gives for the same prices.
 *
 * A holding the server could not price stays unpriced, and a day's move taken
 * from a dated close stays with that date. Allocations are left alone.
 */
export function revaluePortfolioSummary(
  summary: PortfolioSummary,
  live: ReadonlyMap<string, LiveHoldingPrice>,
): PortfolioSummary {
  let value = 0n;
  let today = 0n;
  let moved = false;
  const holdings = summary.holdings.map((holding) => {
    const now = live.get(holding.symbol);
    if (!now || holding.marketValue === null) return holding;
    moved = true;
    const quantity = fixed(holding.quantity);
    const price = fixed(now.price);
    const prevClose = fixed(now.prevClose);
    const marketValue = fixedMultiply(quantity, price);
    value += marketValue - fixed(holding.marketValue);
    const next = {
      ...holding,
      marketPrice: fixedToNumber(price),
      marketValue: fixedToNumber(marketValue),
      unrealizedGain: fixedToNumber(marketValue - fixed(holding.costBasis)),
    };
    if (holding.todayChange === null || holding.todayChangeSource !== 'live') return next;
    const todayChange = fixedMultiply(quantity, price - prevClose);
    today += todayChange - fixed(holding.todayChange);
    return {
      ...next,
      todayChange: fixedToNumber(todayChange),
      todayChangePercent: fixedToNumber(fixedPercent(price - prevClose, prevClose)),
    };
  });
  if (!moved) return summary;

  const add = (total: number | null, delta: bigint) => (total === null ? null : fixedToNumber(fixed(total) + delta));
  const totalValue = add(summary.totalValue, value);
  const totalGain = add(summary.totalGain, value);
  const todayChange = add(summary.todayChange, today);
  const basis = summary.returnBasis ?? 0;
  return {
    ...summary,
    holdings,
    marketValue: add(summary.marketValue, value),
    equityMarketValue: add(summary.equityMarketValue, value),
    unrealizedGain: add(summary.unrealizedGain, value),
    totalValue,
    totalGain,
    totalGainPercent: summary.growth && totalValue !== null
      ? growthPercent(summary.growth, totalValue)
      : totalGain === null || basis <= 0
      ? summary.totalGainPercent
      : fixedToNumber(fixedPercent(fixed(totalGain), fixed(basis))),
    todayChange,
    todayChangePercent: todayChange === null || totalValue === null
      ? summary.todayChangePercent
      : fixedToNumber(fixedPercent(fixed(todayChange), fixed(totalValue) - fixed(todayChange))),
  };
}
