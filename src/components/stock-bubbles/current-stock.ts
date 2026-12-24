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
  bubbles?.clear();
  try { window.localStorage.removeItem(BUBBLES_STORAGE_KEY); } catch { /* storage is blocked: nothing was kept */ }
}
