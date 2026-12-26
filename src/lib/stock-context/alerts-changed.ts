/** Tells the page's bell that an alert was switched on or off from a zone on the chart. */
export const STOCK_ALERTS_CHANGED = 'stock-alerts-changed';
export interface StockAlertsChange { symbol: string; delta: 1 | -1 }
