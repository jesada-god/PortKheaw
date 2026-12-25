import 'server-only';
import { MarketDataError } from '@/src/lib/market-data/errors';
import { YahooProfileProvider } from '@/src/lib/market-data/providers/yahoo/profile';
import type { MarketFigures } from '../types';

const provider = new YahooProfileProvider();

/** Next fiscal year's mean analyst EPS, by the app's own symbols. */
export const loadNextYearEps = (symbols: readonly string[], source: Pick<YahooProfileProvider, 'getNextYearEps'> = provider) => source.getNextYearEps(symbols);

/** `null` when the source does not know the company; throws when it could not be asked. */
export async function loadMarketFigures(symbol: string, source: Pick<YahooProfileProvider, 'getWholeCompany'> = provider): Promise<MarketFigures | null> {
  try {
    return await source.getWholeCompany(symbol);
  } catch (error) {
    if (error instanceof MarketDataError && error.code === 'invalid-symbol') return null;
    throw error;
  }
}
