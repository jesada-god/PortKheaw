import 'server-only';

import { createAdminClient } from '@/src/lib/supabase/admin';
import { getHistoricalMarketDataService } from '@/src/lib/market-data';
import type { HistoricalRange } from '@/src/lib/market-data/types';
import { loadSessionCloses } from '@/src/lib/market-data/daily-snapshot';
import { isTradingDate, lastCompletedSessionDate, previousTradingDate } from '@/src/lib/market-data/market-session';
import { REGULAR_SESSION_OPEN_MINUTE, US_EQUITY_TIMEZONE, zonedParts } from '@/src/lib/market-data/session';
import { onceAcrossServers } from '@/src/lib/shared-daily-cache';
import { calculatePortfolio } from './calculations';
import { currentCycle, portfolioGrowth, type FlowMoment } from './growth';
import type { OptionQuoteInput } from './options/types';
import type { MarketPriceInput, PortfolioGrowth, PortfolioRecord, PortfolioTransaction } from './types';

export interface PortfolioGrowthSet {
  byPortfolio: Record<string, PortfolioGrowth | null>;
  /** Every portfolio read as one, so moving money between two of them is not a flow. */
  aggregate: PortfolioGrowth | null;
}

/** How long a page may wait for closes older than the ones this product keeps. */
const HISTORY_DEADLINE_MS = 3_000;
const HISTORY_SYMBOL_LIMIT = 24;
const DAY_MS = 86_400_000;

/**
 * The session whose close values the portfolio when this money moved: that day's, or
 * the one before for a move made ahead of the opening bell. A session that has not
 * finished has no close, so the prices on screen stand in until it does.
 */
export function flowMoment(transaction: PortfolioTransaction, lastSession: string | null): FlowMoment {
  let date = transaction.occurredAt.slice(0, 10);
  const instant = transaction.occurredAtTime ? new Date(transaction.occurredAtTime) : null;
  if (instant && !Number.isNaN(instant.valueOf())) {
    const parts = zonedParts(instant, US_EQUITY_TIMEZONE);
    const early = parts.hour * 60 + parts.minute < REGULAR_SESSION_OPEN_MINUTE;
    date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day) - (early ? DAY_MS : 0)).toISOString().slice(0, 10);
  }
  const session = isTradingDate(date) ? date : previousTradingDate(date);
  // A date past the last finished session, weekends included, is still "now".
  return session === null || lastSession === null || date > lastSession ? 'now' : session;
}

function rangeFor(oldest: string, now: Date): HistoricalRange {
  const days = (now.getTime() - Date.parse(`${oldest}T00:00:00Z`)) / DAY_MS;
  if (days < 25) return '1m';
  if (days < 85) return '3m';
  if (days < 175) return '6m';
  if (days < 360) return '1y';
  return days < 1_800 ? '5y' : 'max';
}

/**
 * Provider history is split-adjusted, and a ledger before a split still counts the
 * old shares, so the close is put back into the terms of its own day.
 */
function unadjusted(close: number, symbol: string, session: string, ledgers: readonly PortfolioTransaction[][]) {
  const ledger = ledgers.find((items) => items.some((item) => item.type === 'split' && item.symbol === symbol)) ?? [];
  return ledger.reduce((price, item) => item.type === 'split' && item.symbol === symbol && item.occurredAt.slice(0, 10) > session
    ? price * Number(item.quantity) / Number(item.price)
    : price, close);
}

async function loadOlderCloses(needed: Map<string, Set<string>>, now: Date): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  const queue = [...needed].slice(0, HISTORY_SYMBOL_LIMIT);
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [symbol, set] = next;
      const sessions = [...set].sort();
      try {
        // Past closes do not change, so one answer serves every reader and every visit.
        const closes = await onceAcrossServers(['portfolio-flow-closes', symbol, ...sessions], async () => {
          const { data } = await getHistoricalMarketDataService().getHistoricalPrices(symbol, rangeFor(sessions[0]!, now));
          return sessions.map((session) => data.prices
            .filter((bar) => bar.date <= session && Date.parse(session) - Date.parse(bar.date) <= 7 * DAY_MS)
            .sort((left, right) => right.date.localeCompare(left.date))[0]?.close ?? null);
        });
        closes.forEach((close, index) => { if (close !== null) found.set(`${symbol}|${sessions[index]}`, close); });
      } catch { /* The ledger's own last price stands in. */ }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(Array.from({ length: 4 }, worker)),
    new Promise((resolve) => { timer = setTimeout(resolve, HISTORY_DEADLINE_MS); }),
  ]);
  clearTimeout(timer);
  return new Map(found);
}

/**
 * The growth behind every return percentage on the page.
 *
 * Runs the calculation once only to learn which closes it asks for, so an account
 * whose money went in once, before anything was bought, costs no query at all.
 * Any failure returns nulls, and the page keeps the simple percentage.
 */
export async function loadPortfolioGrowth({ portfolios, marketPrices, optionQuotes, now = new Date() }: {
  portfolios: readonly PortfolioRecord[];
  marketPrices: Record<string, MarketPriceInput | null>;
  optionQuotes: Record<string, OptionQuoteInput | null>;
  now?: Date;
}): Promise<PortfolioGrowthSet> {
  try {
    const current = new Map<string, number>();
    for (const [symbol, input] of Object.entries(marketPrices)) {
      if (input && Number(input.price) > 0) current.set(symbol, Number(input.price));
    }
    const ledgers = portfolios.map((portfolio) => {
      const summary = calculatePortfolio(portfolio.transactions, {}, optionQuotes);
      for (const position of summary.optionPositions) {
        const units = position.contracts * position.multiplier;
        if (position.status === 'open' && position.marketValue !== null && units > 0) {
          current.set(position.contractSymbol.toUpperCase(), Math.abs(position.marketValue) / units);
        }
      }
      return currentCycle(portfolio.transactions, summary);
    });
    const contracts = new Set(ledgers.flat().flatMap((item) => item.contractSymbol ? [item.contractSymbol.toUpperCase()] : []));
    const lastSession = lastCompletedSessionDate(now);
    const momentOf = (transaction: PortfolioTransaction) => flowMoment(transaction, lastSession);

    const closes = new Map<string, number>();
    const asked = new Map<string, Set<string>>();
    const price = (instrument: string, moment: FlowMoment) => {
      if (moment === 'now') return current.get(instrument) ?? null;
      const close = closes.get(`${instrument}|${moment}`);
      if (close !== undefined) return close;
      asked.set(instrument, (asked.get(instrument) ?? new Set()).add(moment));
      // The last session's close is captured a little after the bell; until then the screen has it.
      return moment === lastSession ? current.get(instrument) ?? null : null;
    };
    const calculate = (): PortfolioGrowthSet => ({
      byPortfolio: Object.fromEntries(portfolios.map((portfolio, index) =>
        [portfolio.id, portfolioGrowth([ledgers[index]!], momentOf, price)])),
      aggregate: portfolioGrowth(ledgers, momentOf, price),
    });

    const first = calculate();
    if (asked.size === 0) return first;

    const admin = createAdminClient();
    if (admin) {
      const sessions = [...new Set([...asked.values()].flatMap((set) => [...set]))];
      for (const [key, close] of await loadSessionCloses(admin, [...asked.keys()], sessions)) closes.set(key, close);
    }
    const older = new Map<string, Set<string>>();
    for (const [instrument, sessions] of asked) {
      if (contracts.has(instrument)) continue; // No history exists for a contract.
      const missing = [...sessions].filter((session) => session !== lastSession && !closes.has(`${instrument}|${session}`));
      if (missing.length > 0) older.set(instrument, new Set(missing));
    }
    if (older.size > 0) {
      for (const [key, close] of await loadOlderCloses(older, now)) {
        const [symbol, session] = key.split('|') as [string, string];
        closes.set(key, unadjusted(close, symbol, session, ledgers));
      }
    }
    return calculate();
  } catch {
    return { byPortfolio: {}, aggregate: null };
  }
}
