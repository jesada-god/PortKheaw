import type { LivePrice, LivePrices } from '@/src/hooks/useLivePrices';
import type { MarketSession } from '@/src/lib/market-data/market-session';
import { portfolioValuationCoverage } from '@/src/lib/portfolio/aggregate';
import { revaluePortfolioSummary } from '@/src/lib/portfolio/live';
import type { OverviewPrice, PortfolioOverview } from './types';

/** A watchlist row at the price it has moved to. Its little chart stays as rendered. */
export function liveWatchlistItem(item: OverviewPrice, live: LivePrice | undefined): OverviewPrice {
  if (!live) return item;
  return {
    ...item,
    price: live.price,
    change: live.price - live.prevClose,
    changePercent: live.changePercent,
    asOf: live.asOf ?? item.asOf,
    ...(live.us && !live.trading ? { session: 'CLOSED' as const, sessionLabel: 'ตลาดปิด' } : {}),
  };
}

/** The portfolio card at the prices its holdings have moved to. */
export function livePortfolioOverview(
  data: PortfolioOverview,
  live: LivePrices,
  session: MarketSession | null,
): PortfolioOverview {
  if (!data.summary) return data;
  const summary = revaluePortfolioSummary(data.summary, live);
  if (summary === data.summary && session === data.session) return data;
  return { ...data, summary, session, coverage: portfolioValuationCoverage(summary) };
}
