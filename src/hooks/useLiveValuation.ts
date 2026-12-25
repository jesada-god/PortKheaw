'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import type { MarketSession } from '@/src/lib/market-data/market-session';
import { useLivePrices, type LivePrices } from './useLivePrices';

/**
 * Live prices for a page whose totals the server worked out for one session.
 *
 * The server's session decides which two prices a day's move compares, so a page
 * rendered while the US market was shut cannot simply take a trading price: half
 * its figures would be about yesterday. It is rendered again once, at the open,
 * and moves from there. After the close the figures stay where they stopped and
 * only `session`, which picks the words beside them, changes.
 */
export function useLiveValuation(symbols: readonly string[], rendered: MarketSession | null): {
  prices: LivePrices;
  session: MarketSession | null;
} {
  const router = useRouter();
  const all = useLivePrices(symbols);
  const us = [...all.values()].filter((price) => price.us);
  const usTrading = us.some((price) => price.trading);
  const open = rendered === 'OPEN';

  const askedFor = useRef<MarketSession | null>(null);
  useEffect(() => {
    if (open) askedFor.current = null;
    else if (usTrading && askedFor.current !== rendered) {
      askedFor.current = rendered;
      router.refresh();
    }
  }, [open, usTrading, rendered, router]);

  const prices = useMemo(
    () => (open ? all : new Map([...all].filter(([, price]) => !price.us))),
    [all, open],
  );
  return { prices, session: open && us.length > 0 && !usTrading ? 'AFTER_HOURS' : rendered };
}
