'use client';

import { useEffect, useRef, useState } from 'react';
import { startPriceFeed, type FeedPrice, type PriceFeed } from '@/src/lib/live-prices/feed';

/** As many as `/api/market/quotes` answers at once. */
const MAX_SYMBOLS = 30;
const OPEN_MS = 30_000;
/** Trades for a whole list arrive together, one message each; draw them once. */
const DRAW_MS = 250;

export interface LivePrice extends FeedPrice {
  changePercent: number;
  /** When a live trade last moved it; null when none has. */
  asOf: string | null;
}

export type LivePrices = ReadonlyMap<string, LivePrice>;

/**
 * Prices that move while the page is open, by symbol.
 *
 * Empty until a market trades: the figures the page was rendered with are the
 * right ones for a closed market, dated and labelled by the server. A symbol that
 * did move stays here after its market closes, so it never falls back to the
 * older figure from when the page was opened.
 */
export function useLivePrices(symbols: readonly string[]): LivePrices {
  const [prices, setPrices] = useState<LivePrices>(new Map());
  const key = symbols.slice(0, MAX_SYMBOLS).join(',');
  const wanted = useRef<string[]>([]);
  const feed = useRef<PriceFeed | null>(null);

  useEffect(() => {
    wanted.current = key ? key.split(',') : [];
    feed.current?.sync(wanted.current);
  }, [key]);

  useEffect(() => {
    let waiting = new Map<string, FeedPrice>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const draw = () => {
      timer = null;
      const batch = waiting;
      waiting = new Map();
      setPrices((current) => {
        const next = new Map(current);
        let changed = false;
        for (const [symbol, price] of batch) {
          const before = current.get(symbol);
          if (!price.trading && !before) continue;
          if (before && before.price === price.price && before.prevClose === price.prevClose
            && before.trading === price.trading && before.live === price.live) continue;
          changed = true;
          next.set(symbol, {
            ...price,
            changePercent: ((price.price - price.prevClose) / price.prevClose) * 100,
            asOf: price.live ? new Date().toISOString() : before?.asOf ?? null,
          });
        }
        return changed ? next : current;
      });
    };
    const own = startPriceFeed({
      symbols: () => wanted.current,
      openMs: OPEN_MS,
      apply: (symbol, price) => {
        if (!price) return;
        waiting.set(symbol, price);
        timer ??= setTimeout(draw, DRAW_MS);
      },
    });
    feed.current = own;
    return () => {
      if (timer) clearTimeout(timer);
      feed.current = null;
      own.stop();
    };
  }, []);

  return prices;
}
