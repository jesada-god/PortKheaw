import { dayChangeCopy } from '@/src/lib/portfolio/day-change-label';
import type { LivePrice } from '@/src/hooks/useLivePrices';
import type { WatchlistRow } from './rows';

/** A rendered row with the price that has moved since, and words that match it. */
export function withLivePrice(row: WatchlistRow, live: LivePrice | undefined): WatchlistRow {
  if (!live) return row;
  return {
    ...row,
    price: live.price,
    day: {
      change: live.price - live.prevClose,
      changePercent: live.changePercent,
      sessionDate: null,
      source: 'live',
      copy: dayChangeCopy({ source: 'live', sessionDate: null, session: live.trading ? 'OPEN' : 'AFTER_HOURS' }),
    },
  };
}
