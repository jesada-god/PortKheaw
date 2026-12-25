import { computeBackoffDelayMs, resolvePublicMarketWsUrl } from '@/src/lib/market-data/realtime/config';
import { browserSocketFactory, type RealtimeSocket } from '@/src/lib/stock-detail/market-source/realtime-socket';

/**
 * Live trades for the screens that show many stocks at once.
 *
 * One socket for the whole page however many screens want it, open only while
 * somebody watches something. It asks for trades alone, which the gateway takes
 * as "a price is enough": at most one message a second per stock, and never the
 * places kept for the stock page. A stock it refuses is simply asked for again
 * at the next `set`, and its price keeps coming from the ordinary request.
 */
export interface TradeWatch {
  set(symbols: readonly string[]): void;
  stop(): void;
}

type TradeListener = (symbol: string, price: number) => void;

// Written out one by one so the build inlines them.
const PUBLIC_ENV = {
  NEXT_PUBLIC_MARKET_WS_URL: process.env.NEXT_PUBLIC_MARKET_WS_URL,
  NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
  NODE_ENV: process.env.NODE_ENV,
};
const PING_MS = 15_000;
const SILENT_MS = 40_000;

interface Frame {
  type?: string;
  rejected?: string[];
  event?: { kind?: string; symbol?: string; price?: number; timestampMs?: number; session?: string };
}

const watches = new Set<{ symbols: Set<string>; listener: TradeListener }>();
/** Asked for on the current connection. */
const held = new Set<string>();
const lastTradeAt = new Map<string, number>();
let socket: RealtimeSocket | null = null;
let ready = false;
let attempt = 0;
let lastMessageAt = 0;
let retry: ReturnType<typeof setTimeout> | null = null;
let ping: ReturnType<typeof setInterval> | null = null;

function forget(): void {
  if (ping) clearInterval(ping);
  ping = null;
  socket = null;
  ready = false;
  held.clear();
}

function dropped(own: RealtimeSocket): void {
  if (socket !== own) return;
  forget();
  retry = setTimeout(() => { retry = null; reconcile(); }, computeBackoffDelayMs(attempt, { jitter: 'equal' }));
  attempt += 1;
}

function connect(): void {
  const url = resolvePublicMarketWsUrl(PUBLIC_ENV);
  if (!url) return;
  const own = browserSocketFactory(url);
  socket = own;
  own.onClose(() => dropped(own));
  own.onError(() => dropped(own));
  own.onMessage((data) => {
    if (socket !== own) return;
    lastMessageAt = Date.now();
    let frame: Frame;
    try { frame = JSON.parse(data) as Frame; } catch { return; }
    if (frame.type === 'connected') {
      ready = true;
      attempt = 0;
      ping = setInterval(() => {
        if (Date.now() - lastMessageAt < SILENT_MS) own.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        else { own.close('silent'); dropped(own); }
      }, PING_MS);
      reconcile();
    } else if (frame.type === 'limit-exceeded') {
      for (const symbol of frame.rejected ?? []) held.delete(symbol);
    } else if (frame.type === 'event' && frame.event) deliver(frame.event);
  });
}

function deliver({ kind, symbol, price, timestampMs, session }: NonNullable<Frame['event']>): void {
  // The day's change on these screens is about the regular session only.
  if (kind !== 'trade' || session !== 'regular' || !symbol || !timestampMs) return;
  if (typeof price !== 'number' || !(price > 0) || timestampMs < (lastTradeAt.get(symbol) ?? 0)) return;
  lastTradeAt.set(symbol, timestampMs);
  for (const watch of watches) if (watch.symbols.has(symbol)) watch.listener(symbol, price);
}

function reconcile(): void {
  const wanted = new Set([...watches].flatMap((watch) => [...watch.symbols]));
  if (wanted.size === 0) {
    if (retry) clearTimeout(retry);
    retry = null;
    attempt = 0;
    const own = socket;
    forget();
    own?.close('nothing-to-watch');
    return;
  }
  if (!socket) { if (!retry) connect(); return; }
  if (!ready) return;
  const change = (type: 'subscribe' | 'unsubscribe', symbols: string[]) => {
    if (symbols.length > 0) socket?.send(JSON.stringify({ type, symbols, channels: ['trades'] }));
  };
  const gone = [...held].filter((symbol) => !wanted.has(symbol));
  const added = [...wanted].filter((symbol) => !held.has(symbol));
  for (const symbol of gone) held.delete(symbol);
  for (const symbol of added) held.add(symbol);
  change('unsubscribe', gone);
  change('subscribe', added);
}

export function watchTrades(listener: TradeListener): TradeWatch {
  const watch = { symbols: new Set<string>(), listener };
  watches.add(watch);
  return {
    set(symbols) { watch.symbols = new Set(symbols); reconcile(); },
    stop() { watches.delete(watch); reconcile(); },
  };
}
