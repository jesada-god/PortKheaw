import type { TradeWatch } from './trades';

/** Every market closed, or the last request failed. */
export const IDLE_MS = 60_000;
/**
 * How long a live trade outranks the ordinary answer, which the server may have
 * kept for half a minute. Without it the price would step back every round.
 */
const TRADE_WINS_MS = 45_000;

export interface FeedPrice {
  price: number;
  /** The close the day's change is measured from. */
  prevClose: number;
  /** Whether its market is trading. */
  trading: boolean;
  /** It came from a live trade rather than from the last round of asking. */
  live: boolean;
  /** A US share, which trades to the exchange's hours. */
  us: boolean;
}

interface Answer {
  data: {
    open: boolean;
    /** The ones the live connection can follow right now. */
    stream?: string[];
    quotes: Array<{ symbol: string; price: number | null; prevClose: number | null; trading?: boolean; us?: boolean }>;
  } | null;
}

export interface PriceFeed {
  /** Call when the list of symbols changes. */
  sync(symbols: readonly string[]): void;
  stop(): void;
}

/**
 * Prices a list of stocks in one request on a schedule, and follows live trades
 * in between when it can. Asks for nothing while the page is hidden or the list
 * is empty.
 */
export function startPriceFeed({ symbols: list, openMs, apply }: {
  symbols: () => string[];
  /** Between rounds while something trades. */
  openMs: number;
  /** `null` when an answer came without a price for the symbol. */
  apply: (symbol: string, price: FeedPrice | null) => void;
}): PriceFeed {
  let asked = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let request: AbortController | null = null;
  let stopped = false;
  let stream: string[] = [];
  let watch: TradeWatch | null = null;
  let loading = false;
  const closes = new Map<string, number>();
  const trades = new Map<string, { price: number; at: number }>();

  const onTrade = (symbol: string, price: number) => {
    const prevClose = closes.get(symbol);
    if (!prevClose || !stream.includes(symbol)) return;
    trades.set(symbol, { price, at: Date.now() });
    apply(symbol, { price, prevClose, trading: true, live: true, us: true });
  };

  const follow = (symbols: string[]) => {
    stream = symbols;
    if (watch) watch.set(stream);
    else if (stream.length > 0 && !loading) {
      loading = true;
      void import('./trades').then(({ watchTrades }) => {
        if (stopped) return;
        watch = watchTrades(onTrade);
        watch.set(stream);
      }).catch(() => { loading = false; });
    }
  };

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    request?.abort();
    request = null;
  };
  const pause = () => { cancel(); follow([]); };

  const refresh = async () => {
    cancel();
    const symbols = list();
    if (symbols.length === 0 || document.visibilityState !== 'visible') return;
    asked = new Set(symbols);
    const own = new AbortController();
    request = own;
    let next = IDLE_MS;
    let data: Answer['data'] = null;
    try {
      const query = new URLSearchParams({ symbols: symbols.join(',') });
      const response = await fetch(`/api/market/quotes?${query}`, { cache: 'no-store', signal: own.signal });
      const answer = await response.json() as Answer;
      if (response.ok) data = answer.data;
      if (data?.open) next = openMs;
    } catch { /* aborted, offline or not JSON: the next round tries again */ }
    if (request !== own) return;
    request = null;
    if (data) follow((data.stream ?? []).filter((symbol) => asked.has(symbol)));
    const found = new Map(data?.quotes.map((quote) => [quote.symbol, quote]));
    for (const symbol of symbols) {
      const quote = found.get(symbol);
      if (quote?.price && quote.prevClose) {
        closes.set(symbol, quote.prevClose);
        const trade = trades.get(symbol);
        const live = Boolean(trade && stream.includes(symbol) && Date.now() - trade.at < TRADE_WINS_MS);
        apply(symbol, {
          price: live ? trade!.price : quote.price,
          prevClose: quote.prevClose,
          trading: quote.trading ?? false,
          live,
          us: quote.us ?? false,
        });
      } else apply(symbol, null);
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
      if (symbols.length === 0) { pause(); return; }
      if (stream.some((symbol) => !symbols.includes(symbol))) follow(stream.filter((symbol) => symbols.includes(symbol)));
      if ((!timer && !request) || symbols.some((symbol) => !asked.has(symbol))) void refresh();
    },
    stop() {
      stopped = true;
      pause();
      watch?.stop();
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
