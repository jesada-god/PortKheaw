import type { StockBubblesInstance } from './stock-bubbles';

/** While something trades. The server keeps one answer per symbol for 30 seconds. */
export const OPEN_MS = 15_000;
/** Every market closed, or the last request failed. */
export const IDLE_MS = 60_000;

interface Answer {
  data: {
    open: boolean;
    quotes: Array<{ symbol: string; price: number | null; prevClose: number | null }>;
  } | null;
}

export interface BubblePriceFeed {
  /** Call when the list of bubbles changes. */
  sync(symbols: readonly string[]): void;
  stop(): void;
}

/** Prices every bubble in one request, and asks for nothing while hidden or empty. */
export function startBubblePriceFeed(
  bubbles: Pick<StockBubblesInstance, 'symbols' | 'update'>,
): BubblePriceFeed {
  // Remembered from an earlier visit, so not today's figure until an answer says so.
  const unverified = new Set(bubbles.symbols());
  let asked = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let request: AbortController | null = null;

  const pause = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    request?.abort();
    request = null;
  };

  const refresh = async () => {
    pause();
    const symbols = bubbles.symbols();
    if (symbols.length === 0 || document.visibilityState !== 'visible') return;
    asked = new Set(symbols);
    const own = new AbortController();
    request = own;
    let next = IDLE_MS;
    let quotes: NonNullable<Answer['data']>['quotes'] = [];
    try {
      const query = new URLSearchParams({ symbols: symbols.join(',') });
      const response = await fetch(`/api/market/quotes?${query}`, { cache: 'no-store', signal: own.signal });
      const { data } = await response.json() as Answer;
      if (response.ok && data) {
        quotes = data.quotes;
        if (data.open) next = OPEN_MS;
      }
    } catch { /* aborted, offline or not JSON: the next round tries again */ }
    if (request !== own) return;
    request = null;
    const found = new Map(quotes.map((quote) => [quote.symbol, quote]));
    for (const symbol of symbols) {
      const quote = found.get(symbol);
      if (quote?.price && quote.prevClose) {
        bubbles.update(symbol, { price: quote.price, prevClose: quote.prevClose });
      } else if (unverified.has(symbol)) {
        // An old percentage must not pass for today's: show a dash instead.
        bubbles.update(symbol, { price: undefined, prevClose: undefined, pct: undefined });
      }
      unverified.delete(symbol);
    }
    timer = setTimeout(() => void refresh(), next);
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') void refresh();
    else pause();
  };
  document.addEventListener('visibilitychange', onVisibility);
  void refresh();

  return {
    sync(symbols) {
      if (symbols.length === 0) pause();
      else if ((!timer && !request) || symbols.some((symbol) => !asked.has(symbol))) void refresh();
    },
    stop() {
      pause();
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
