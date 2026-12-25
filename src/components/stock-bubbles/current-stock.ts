import { rememberOnAccount } from '@/src/lib/account-state/client';
import type { BubblePrice, BubbleStock, StockBubblesInstance } from './stock-bubbles';

export const BUBBLES_STORAGE_KEY = 'stock-bubbles';

/**
 * Joins the stock page to the bubbles, which live above every page.
 *
 * The bubble code loads on its own after the page is up, so the stock on screen
 * is kept here and handed over whenever the two finally meet.
 */
let bubbles: StockBubblesInstance | null = null;
let current: BubbleStock | null = null;
/**
 * The list the account holds, as far as this page knows; null until it has been
 * read. Nothing is sent before that: opening a stock from a link would otherwise
 * replace the account's list with this device's old one.
 */
let onAccount: string | null = null;
let adopting = false;

const summary = (list: readonly BubbleStock[]) => list.map((stock) => stock.symbol).join();

/** Sends the list when a stock was opened or dismissed; a moved bubble is this screen's own business. */
export function recentStocksChanged(): void {
  if (!bubbles || adopting || onAccount === null) return;
  const list = bubbles.recent().map(({ symbol, name, logo }) => ({ symbol, name, logo }));
  if (summary(list) === onAccount) return;
  onAccount = summary(list);
  rememberOnAccount('recent-stocks', list, 800);
}

function parseRecent(value: unknown): BubbleStock[] | null {
  if (!Array.isArray(value)) return null;
  return (value as Partial<BubbleStock>[]).filter((stock) => typeof stock?.symbol === 'string' && stock.symbol).slice(0, 5)
    .map(({ symbol, name, logo }) => ({
      symbol: symbol!,
      ...(typeof name === 'string' && { name }),
      ...(typeof logo === 'string' && { logo }),
    }));
}

/** Takes the account's list; undefined when it holds none, or a change made here is still on its way. */
export function adoptRecentStocks(value: unknown): void {
  const first = onAccount === null;
  const list = parseRecent(value);
  if (list) {
    onAccount = summary(list);
    if (bubbles) {
      adopting = true;
      try { bubbles.adopt(list); } finally { adopting = false; }
    } else {
      try {
        const kept = JSON.parse(window.localStorage.getItem(BUBBLES_STORAGE_KEY) ?? 'null') as object | null;
        window.localStorage.setItem(BUBBLES_STORAGE_KEY, JSON.stringify({ ...kept, list }));
      } catch { /* storage is blocked, or what it held is unreadable */ }
    }
  } else if (first) {
    onAccount = '';
  }
  // A stock opened before the account had answered.
  if (first && current) recentStocksChanged();
}

/** Returns the detachment. */
export function attachBubbles(instance: StockBubblesInstance): () => void {
  bubbles = instance;
  if (current) instance.view(current);
  return () => { if (bubbles === instance) bubbles = null; };
}

export function viewStock(stock: BubbleStock): void {
  current = stock;
  bubbles?.view(stock);
}

export function leaveStock(): void {
  current = null;
  bubbles?.leave();
}

export function updateViewedPrice(symbol: string, price: BubblePrice): void {
  if (current?.symbol === symbol) current = { ...current, ...price };
  bubbles?.update(symbol, price);
}

/** On sign-out, whether or not the bubbles are on screen at that moment. */
export function clearStockBubbles(): void {
  current = null;
  // Signing out empties this screen, not the account.
  onAccount = null;
  bubbles?.clear();
  try { window.localStorage.removeItem(BUBBLES_STORAGE_KEY); } catch { /* storage is blocked: nothing was kept */ }
}
