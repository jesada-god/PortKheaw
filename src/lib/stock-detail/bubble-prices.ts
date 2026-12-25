import 'server-only';

import { commodityContract } from '@/src/lib/market-data/commodities';
import { commodityMarketAsset, continuousMarketAsset } from '@/src/lib/overview/market-assets';
import { loadPortfolioPrices } from '@/src/lib/overview/service';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import { resolveCommodityMarketSession } from './continuous-client';
import { commodityAcceptedQuoteResource, loadCommodityAcceptedMarket } from './commodity-snapshot';
import { continuousAcceptedQuoteResource, loadContinuousAcceptedMarket } from './continuous-snapshot';

export interface BubbleQuote {
  symbol: string;
  price: number | null;
  /** What the stock page measures the day's change from. */
  prevClose: number | null;
  /** Whether its market is in its main trading hours. */
  trading: boolean;
  /** A US share, as opposed to a coin or a futures contract. */
  us: boolean;
}

export interface BubblePrices {
  /** Whether any of them can still move right now. */
  open: boolean;
  /** US shares in the regular session: the ones the live gateway carries. */
  stream: string[];
  quotes: BubbleQuote[];
}

interface Loaded { quote: BubbleQuote; open: boolean }

const cache = new SharedRequestCache();
const unavailable = (symbol: string, us: boolean): Loaded => ({
  quote: { symbol, price: null, prevClose: null, trading: false, us }, open: false,
});

/** Crypto and futures: the loaders their own stock pages open with. */
async function loadOutsideUsMarket(symbol: string, now: Date): Promise<Loaded> {
  const continuous = continuousMarketAsset(symbol);
  const commodity = commodityMarketAsset(symbol);
  const contract = commodity ? commodityContract(symbol) : null;
  try {
    const { value } = await cache.resolve(`bubble-price:${symbol}`, async () => {
      if (continuous) return continuousAcceptedQuoteResource(symbol, await loadContinuousAcceptedMarket(continuous, now));
      if (commodity && contract) return commodityAcceptedQuoteResource(symbol, await loadCommodityAcceptedMarket(commodity, contract, now));
      throw new Error('unknown market');
    }, { freshMs: 30_000, staleMs: 5 * 60_000, errorMs: 30_000 });
    const open = Boolean(continuous) || resolveCommodityMarketSession(now.toISOString()).phase !== 'CLOSED';
    return {
      quote: {
        symbol,
        price: value.data?.price ?? null,
        prevClose: value.data?.previousRegularClose ?? value.data?.previousClose ?? null,
        trading: open,
        us: false,
      },
      open,
    };
  } catch {
    return unavailable(symbol, false);
  }
}

/** One answer for all the bubbles, or for a watchlist, on the price rules of the stock page header. */
export async function loadBubblePrices(symbols: readonly string[], now = new Date()): Promise<BubblePrices> {
  const outside = symbols.filter((symbol) => continuousMarketAsset(symbol) || commodityMarketAsset(symbol));
  const listed = symbols.filter((symbol) => !outside.includes(symbol));
  const [shares, others] = await Promise.all([
    listed.length > 0 ? loadPortfolioPrices(listed, now) : null,
    Promise.all(outside.map((symbol) => loadOutsideUsMarket(symbol, now))),
  ]);
  const loaded = [
    ...listed.map((symbol): Loaded => {
      const price = shares?.get(symbol)?.display;
      if (!price || price.price === null) return unavailable(symbol, true);
      return {
        quote: {
          symbol,
          price: price.price,
          prevClose: price.change === null ? null : price.price - price.change,
          trading: price.session === 'REGULAR',
          us: true,
        },
        open: price.session !== 'CLOSED',
      };
    }),
    ...others,
  ];
  return {
    open: loaded.some((item) => item.open),
    stream: loaded.filter(({ quote }) => quote.us && quote.trading).map(({ quote }) => quote.symbol),
    quotes: loaded.map((item) => item.quote),
  };
}
