import { sameSymbol } from './load';
import type { PriceAlert } from '@/src/lib/alerts/types';

/** Alerts of every kind switched on for one stock: price, percent and report date. */
export function countActiveAlerts(symbol: string, alerts: readonly Pick<PriceAlert, 'symbol' | 'enabled'>[]): number {
  return alerts.filter((alert) => alert.enabled && sameSymbol(alert.symbol, symbol)).length;
}
