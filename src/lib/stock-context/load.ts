import 'server-only';

import { calculatePortfolio } from '@/src/lib/portfolio/calculations';
import { positionCost, type SplitEvent } from '@/src/lib/portfolio/cost-line';
import type { PortfolioRecord } from '@/src/lib/portfolio/types';
import type { PriceAlert } from '@/src/lib/alerts/types';
import type { StockAlert, StockPosition } from './types';

/** `BRK-B` and `BRK.B` are one stock. */
const spelling = (symbol: string) => symbol.trim().toUpperCase().replace('-', '.');
export const sameSymbol = (left: string, right: string) => spelling(left) === spelling(right);

export interface SplitHistory {
  splits: SplitEvent[];
  /** Split-adjusted daily closes, oldest first. */
  closes: { date: string; close: number }[];
}

/**
 * The reader's position in one stock across all their portfolios.
 *
 * Splits are matched portfolio by portfolio: a split recorded in one says
 * nothing about the shares held in another. A portfolio whose ledger cannot be
 * replayed makes the whole answer unavailable, because an average that silently
 * leaves shares out would look like a real one.
 */
export async function loadPosition(
  symbol: string,
  portfolios: readonly PortfolioRecord[],
  loadSplits: (since: string) => Promise<SplitHistory | null>,
): Promise<StockPosition> {
  const held = [];
  try {
    for (const portfolio of portfolios) {
      const lots = calculatePortfolio(portfolio.transactions).holdings
        .filter((holding) => sameSymbol(holding.symbol, symbol))
        .flatMap((holding) => holding.lots)
        .filter((lot) => lot.remainingQuantity > 0);
      if (!lots.length) continue;
      const recordedSplits = portfolio.transactions.flatMap((item) => {
        const ratio = Number(item.quantity) / Number(item.price);
        return item.type === 'split' && item.symbol && sameSymbol(item.symbol, symbol) && ratio > 0 && Number.isFinite(ratio)
          ? [{ at: item.occurredAt, ratio }] : [];
      });
      held.push({ lots, recordedSplits });
    }
  } catch {
    return { status: 'unavailable' };
  }
  if (!held.length) return { status: 'none' };

  const since = held.flatMap((item) => item.lots.map((lot) => lot.occurredAt)).sort()[0];
  const history = await loadSplits(since).catch(() => null);
  let quantity = 0;
  let cost = 0;
  let splitApplied = false;
  for (const { lots, recordedSplits } of held) {
    const part = positionCost({ lots, recordedSplits, splits: history?.splits ?? [], closes: history?.closes ?? [] });
    if (!part) return { status: 'split-unclear' };
    quantity += part.quantity;
    cost += part.quantity * part.averageCost;
    splitApplied ||= part.splitApplied;
  }
  return { status: 'held', quantity, averageCost: cost / quantity, splitApplied, splitsChecked: history != null };
}

export function alertsFor(symbol: string, alerts: readonly PriceAlert[]): StockAlert[] {
  return alerts.flatMap(({ id, symbol: own, condition, targetValue, enabled }) => (
    sameSymbol(own, symbol) && (condition === 'above' || condition === 'below') ? [{ id, condition, targetValue, enabled }] : []
  ));
}
