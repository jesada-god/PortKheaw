import Header from '@/src/components/layout/Header';
import { loadBoardItem } from '@/src/lib/market-overview/board';
import type { BoardInstrument } from '@/src/lib/market-overview/board-catalog';
import { MarketPanel } from './MarketPanel';

/**
 * The page behind an index, VIX, the ten-year, the dollar or a currency pair.
 *
 * Not the stock page with fields hidden: none of these has a company, news of
 * its own, options here, or a watchlist row, so none of that is loaded.
 */
export async function MarketInstrumentPage({ instrument }: { instrument: BoardInstrument }) {
  const now = new Date();
  const item = await loadBoardItem(instrument, now);
  return (
    <div className="min-w-0">
      <Header title={instrument.name} subtitle={instrument.summary} backHref="/" />
      <div className="mx-auto w-full max-w-3xl px-[var(--page-gutter)] py-4 sm:py-6">
        <MarketPanel item={item} now={now.toISOString()} showPrice />
      </div>
    </div>
  );
}
