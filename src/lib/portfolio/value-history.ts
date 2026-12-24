import { calculatePortfolio } from './calculations';
import type { PortfolioTransaction } from './types';

/*
 * มูลค่าพอร์ตย้อนหลัง — what the portfolio was worth at each past close.
 *
 * Nothing is stored for this. For every trading day in the range the ledger is
 * replayed up to that day (the same `calculatePortfolio` every other figure
 * comes from) and priced at that day's close, so the line can never disagree
 * with the ledger, and editing an old trade redraws the past correctly.
 *
 * Open option contracts have no historical marks, so a day holding one values
 * each contract at its remaining cost — what was paid for a long, minus the
 * credit still owed back on a short. Leaving them out made the line drop by the
 * premium the moment a contract was opened, which is a loss that never happened.
 * `optionsAtCost` says so for the caption to admit it.
 */

export interface DailyClose {
  date: string;
  close: number;
}

export interface ValueHistoryPoint {
  date: string;
  /** Null when a held symbol had no close yet on that day: a gap, not a zero. */
  value: number | null;
  /** Money put in minus money taken out, by that day. Lets the reader tell growth from deposits. */
  invested: number;
}

export interface ValueHistory {
  points: ValueHistoryPoint[];
  /** Some day held an open contract, valued at its remaining cost. */
  optionsAtCost: boolean;
}

/** The symbols whose closes the history needs: every share the ledgers ever touched. */
export function valueHistorySymbols(ledgers: readonly PortfolioTransaction[][]): string[] {
  const symbols = new Set<string>();
  for (const ledger of ledgers) {
    for (const transaction of ledger) {
      if (transaction.symbol && (transaction.type === 'acquisition' || transaction.type === 'disposal'
        || transaction.type === 'initial_position' || transaction.type === 'transfer_in' || transaction.type === 'transfer_out')) {
        symbols.add(transaction.symbol);
      }
      if ((transaction.type === 'exercise' || transaction.type === 'assignment') && transaction.underlyingSymbol) {
        symbols.add(transaction.underlyingSymbol);
      }
    }
  }
  return [...symbols].sort();
}

function dayOf(transaction: PortfolioTransaction) {
  return (transaction.occurredAt ?? '').slice(0, 10);
}

export function buildValueHistory({
  ledgers,
  closes,
  dates,
}: {
  ledgers: readonly PortfolioTransaction[][];
  closes: Record<string, DailyClose[]>;
  /** Trading days to plot, oldest first. */
  dates: string[];
}): ValueHistory {
  const sorted = Object.fromEntries(Object.entries(closes).map(([symbol, list]) =>
    [symbol, [...list].sort((left, right) => left.date.localeCompare(right.date))]));
  const cursor: Record<string, number> = {};
  let optionsAtCost = false;

  const points = dates.map((date): ValueHistoryPoint => {
    // Last close on or before `date`, walked forward once across the whole run.
    const prices: Record<string, number> = {};
    for (const [symbol, list] of Object.entries(sorted)) {
      let index = cursor[symbol] ?? -1;
      while (index + 1 < list.length && list[index + 1].date <= date) index += 1;
      cursor[symbol] = index;
      if (index >= 0) prices[symbol] = list[index].close;
    }

    let value: number | null = 0;
    let invested = 0;
    for (const ledger of ledgers) {
      /*
       * Daily closes from the price providers are split-ADJUSTED: NVDA's close
       * before its 10-for-1 already reads as a tenth. So a past day is counted
       * in today's share terms — the ledger up to that day, plus every split
       * that came after it — or the line would show a fall the holder never had.
       */
      const upTo = ledger.filter((transaction) => dayOf(transaction) <= date || transaction.type === 'split');
      if (upTo.length === 0) continue;
      try {
        const summary = calculatePortfolio(upTo, prices, {}, date);
        invested += summary.netDepositedCapital + summary.netTransferredCapital;
        let optionsValue = 0;
        for (const position of summary.optionPositions) {
          if (position.status !== 'open') continue;
          optionsAtCost = true;
          optionsValue += position.side === 'short' ? -position.remainingCost : position.remainingCost;
        }
        if (value !== null) {
          value = summary.equityMarketValue === null
            ? null
            : value + summary.cashBalance + summary.equityMarketValue + optionsValue;
        }
      } catch {
        // A ledger that cannot be replayed to this day (out-of-order history) leaves a gap.
        value = null;
      }
    }
    return { date, value: value === null ? null : Math.round(value * 100) / 100, invested: Math.round(invested * 100) / 100 };
  });

  // Days before the first transaction are not part of the story.
  const first = points.findIndex((point) => point.invested !== 0 || (point.value !== null && point.value !== 0));
  return { points: first === -1 ? [] : points.slice(first), optionsAtCost };
}
