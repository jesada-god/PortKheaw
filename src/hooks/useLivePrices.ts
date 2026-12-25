'use client';

import { useEffect, useRef, useState } from 'react';
import { startPriceFeed, type FeedPrice, type PriceFeed } from '@/src/lib/live-prices/feed';

/** As many as `/api/market/quotes` answers at once. */
const MAX_SYMBOLS = 30;
const OPEN_MS = 30_000;

export interface LivePrice extends FeedPrice {
  changePercent: number;
}

/**
 * Prices that move while the page is open, by symbol.
 *
 * Empty until a market trades: the figures the page was rendered with are the
 * right ones for a closed market, dated and labelled by the server. A symbol that
 * did move stays here after its market closes, so it never falls back to the
 * older figure from when the page was opened.
 */
export function useLivePrices(symbols: readonly string[]): ReadonlyMap<string, LivePrice> {
  const [prices, setPrices] = useState<ReadonlyMap<string, LivePrice>>(new Map());
  const key = symbols.slice(0, MAX_SYMBOLS).join(',');
  const wanted = useRef<string[]>([]);
  const feed = useRef<PriceFeed | null>(null);

  useEffect(() => {
    wanted.current = key ? key.split(',') : [];
    feed.current?.sync(wanted.current);
  }, [key]);

  useEffect(() => {
    const own = startPriceFeed({
      symbols: () => wanted.current,
      openMs: OPEN_MS,
      apply: (symbol, next) => setPrices((current) => {
        const before = current.get(symbol);
        if (!next || (!next.trading && !before)) return current;
        if (before && before.price === next.price && before.prevClose === next.prevClose
          && before.trading === next.trading && before.live === next.live) return current;
        return new Map(current).set(symbol, {
          ...next, changePercent: ((next.price - next.prevClose) / next.prevClose) * 100,
        });
      }),
    });
    feed.current = own;
    return () => { feed.current = null; own.stop(); };
  }, []);

  return prices;
}
