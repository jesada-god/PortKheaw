import 'server-only';

import { YahooProfileProvider } from '@/src/lib/market-data/providers/yahoo/profile';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import type { StockKeyFigures } from './key-figures-view';
import { within } from './within';

const CACHE_POLICY = {
  freshMs: 30 * 60_000,
  // These move by the day, so yesterday's answer beats an empty band.
  staleMs: 24 * 60 * 60_000,
  errorMs: 5 * 60_000,
} as const;

const WAIT_MS = 2_500;

const sharedCache = new SharedRequestCache();

/** `null` when the source is down or slow; the page opens without these cells. */
export async function loadKeyFigures(
  rawSymbol: string,
  options: {
    source?: { getKeyFigures(symbol: string): Promise<StockKeyFigures> };
    cache?: SharedRequestCache;
    waitMs?: number;
  } = {},
): Promise<StockKeyFigures | null> {
  const symbol = rawSymbol.trim().toUpperCase();
  const source = options.source ?? new YahooProfileProvider();
  return within(
    (options.cache ?? sharedCache)
      .resolve(`key-figures:${symbol}`, () => source.getKeyFigures(symbol), CACHE_POLICY)
      .then((resolution) => resolution.value),
    options.waitMs ?? WAIT_MS,
  );
}
