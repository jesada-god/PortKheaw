import { startPriceFeed, type PriceFeed } from '@/src/lib/live-prices/feed';
import type { StockBubblesInstance } from './stock-bubbles';

/** While something trades. The server keeps one answer per symbol for 30 seconds. */
export const OPEN_MS = 15_000;
export { IDLE_MS } from '@/src/lib/live-prices/feed';

export type BubblePriceFeed = PriceFeed;

/** Prices every bubble. */
export function startBubblePriceFeed(
  bubbles: Pick<StockBubblesInstance, 'symbols' | 'update'>,
): BubblePriceFeed {
  // Remembered from an earlier visit, so not today's figure until an answer says so.
  const unverified = new Set(bubbles.symbols());
  return startPriceFeed({
    symbols: () => bubbles.symbols(),
    openMs: OPEN_MS,
    apply(symbol, quote) {
      if (quote) {
        bubbles.update(symbol, { price: quote.price, prevClose: quote.prevClose });
      } else if (unverified.has(symbol)) {
        // An old percentage must not pass for today's: show a dash instead.
        bubbles.update(symbol, { price: undefined, prevClose: undefined, pct: undefined });
      }
      unverified.delete(symbol);
    },
  });
}
