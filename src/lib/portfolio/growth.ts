import { cashEffectForTransaction } from './cash-preview';
import { calculateOptionLedger } from './options/calculations';
import { orderedTransactions } from './calculations';
import type { PortfolioGrowth, PortfolioSummary, PortfolioTransaction } from './types';

/*
 * How much the portfolio has GROWN, with the owner's own deposits and withdrawals
 * taken out: a time-weighted return.
 *
 * Dividing the gain by the money put in made every deposit shrink the percentage:
 * +49.66% became +39.73% the moment 2,000 arrived, and stayed there after the 2,000
 * left again. Here the portfolio is valued just before each movement of money, the
 * growth up to that point is locked in, and the count goes on from the new amount.
 * Money coming or going therefore never changes the percentage.
 *
 * It follows that the percentage and the gain in money can disagree in sign: a small
 * sum that doubled followed by a large sum that slipped is good growth and a loss in
 * dollars. Both are true, so nothing may derive one from the other.
 */

/** Which price to use for a flow: a finished session's close, or what is known now. */
export type FlowMoment = string | 'now';

/** The price of one share, or of one unit of a contract, at that moment. Null when unknown. */
export type FlowPrice = (instrument: string, moment: FlowMoment) => number | null;

/** The transactions of the cycle still running; a finished cycle has its own result. */
export function currentCycle(transactions: PortfolioTransaction[], summary: PortfolioSummary): PortfolioTransaction[] {
  return orderedTransactions(transactions).slice(summary.closedTransactionCount ?? 0);
}

const transferKey = (transaction: PortfolioTransaction) => transaction.transferId ?? transaction.transferGroupId ?? null;

function isFlow(transaction: PortfolioTransaction) {
  return transaction.type === 'deposit' || transaction.type === 'withdrawal' || transaction.type === 'adjustment'
    || transaction.type === 'transfer_in' || transaction.type === 'transfer_out' || transaction.type === 'initial_position';
}

interface Book {
  cash: number;
  shares: Map<string, { quantity: number; lastPrice: number }>;
  seen: PortfolioTransaction[];
  hasOptions: boolean;
}

const usdPrice = (transaction: PortfolioTransaction) => Number(transaction.normalizedPriceUsd ?? transaction.price ?? 0);

function post(book: Book, transaction: PortfolioTransaction) {
  book.cash += cashEffectForTransaction(transaction);
  book.seen.push(transaction);
  if (transaction.contractSymbol) book.hasOptions = true;

  const move = (symbol: string, change: number, price: number) => {
    const held = book.shares.get(symbol) ?? { quantity: 0, lastPrice: 0 };
    held.quantity += change;
    if (price > 0) held.lastPrice = price;
    book.shares.set(symbol, held);
  };
  const quantity = Number(transaction.quantity ?? 0);
  switch (transaction.type) {
    case 'acquisition':
    case 'initial_position':
      move(transaction.symbol!, quantity, usdPrice(transaction));
      break;
    case 'disposal':
      move(transaction.symbol!, -quantity, usdPrice(transaction));
      break;
    case 'transfer_in':
    case 'transfer_out':
      if (transaction.symbol && !transaction.contractSymbol && quantity > 0) {
        const into = transaction.type === 'transfer_in';
        move(transaction.symbol, into ? quantity : -quantity, into ? Number(transaction.transferCostBasisUsd ?? 0) / quantity : 0);
      }
      break;
    case 'split': {
      const held = book.shares.get(transaction.symbol!);
      const ratio = quantity / Number(transaction.price);
      if (held && ratio > 0 && Number.isFinite(ratio)) {
        held.quantity *= ratio;
        held.lastPrice /= ratio;
      }
      break;
    }
    case 'exercise':
    case 'assignment': {
      const buys = (transaction.type === 'exercise') === (transaction.optionKind === 'call');
      const shares = quantity * Number(transaction.multiplier ?? 100);
      move(transaction.underlyingSymbol!, buys ? shares : -shares, Number(transaction.strikePrice ?? 0));
      break;
    }
  }
}

function valueOf(book: Book, moment: FlowMoment, price: FlowPrice): number {
  let value = book.cash;
  for (const [symbol, held] of book.shares) {
    if (Math.abs(held.quantity) < 1e-9) continue;
    // With no quote for that day, what it last changed hands at is the nearest fact there is.
    value += held.quantity * (price(symbol, moment) ?? held.lastPrice);
  }
  if (book.hasOptions) {
    for (const position of calculateOptionLedger(book.seen, {}, moment === 'now' ? undefined : moment).positions) {
      if (position.status !== 'open') continue;
      const sign = position.side === 'short' ? -1 : 1;
      const mark = price(position.contractSymbol.toUpperCase(), moment);
      value += sign * (mark === null ? position.remainingCost : mark * position.contracts * position.multiplier);
    }
  }
  return value;
}

/**
 * Growth across one portfolio, or several read as one.
 *
 * Money or shares moved between two of the given portfolios are not a flow for the
 * pair. Shares arriving from outside come in at the cost they carry, as they do in
 * the gain, so a position imported at 100 and worth 150 reads +50%.
 *
 * Null when there is no meaningful base (nothing put in yet, or a portfolio that was
 * worth nothing or less when money moved); the caller then keeps the simple percentage.
 */
export function portfolioGrowth(
  ledgers: readonly PortfolioTransaction[][],
  momentOf: (transaction: PortfolioTransaction) => FlowMoment,
  price: FlowPrice,
): PortfolioGrowth | null {
  const books: Book[] = ledgers.map(() => ({ cash: 0, shares: new Map(), seen: [], hasOptions: false }));
  const owner = new Map<PortfolioTransaction, Book>();
  ledgers.forEach((ledger, index) => ledger.forEach((transaction) => owner.set(transaction, books[index]!)));
  const all = orderedTransactions(ledgers.flat());
  const leaving = new Set(all.filter((item) => item.type === 'transfer_out').map(transferKey).filter(Boolean));
  const total = (moment: FlowMoment) => books.reduce((sum, book) => sum + valueOf(book, moment, price), 0);

  let factor = 1;
  let base: number | null = null;
  try {
    for (const transaction of all) {
      const book = owner.get(transaction)!;
      if (!isFlow(transaction)) {
        post(book, transaction);
        continue;
      }
      const moment = momentOf(transaction);
      const cash = cashEffectForTransaction(transaction);
      const asset = transaction.type === 'initial_position' || transaction.transferCostBasisUsd != null;
      if (cash === 0 && !asset) {
        post(book, transaction);
        continue;
      }
      const before = base === null ? 0 : total(moment);
      post(book, transaction);
      let after: number;
      if (transaction.type === 'initial_position') {
        after = before + cash + Number(transaction.quantity ?? 0) * usdPrice(transaction)
          + Number(transaction.normalizedFeeUsd ?? transaction.fee ?? 0);
      } else if (asset && transaction.type === 'transfer_in' && !leaving.has(transferKey(transaction))) {
        after = before + cash + Number(transaction.transferCostBasisUsd);
      } else if (asset) {
        after = total(moment);
      } else {
        after = before + cash;
      }
      if (base === null) {
        // Trades entered ahead of the first deposit keep their result: it is measured on that deposit.
        if (after > 0) base = after;
        continue;
      }
      if (!(before > 0) || !(after > 0)) return null;
      factor *= before / base;
      base = after;
    }
  } catch {
    return null;
  }
  return base !== null && Number.isFinite(factor) && Number.isFinite(base) ? { factor, base } : null;
}

/** The percentage for a portfolio worth `value` now. */
export function growthPercent(growth: PortfolioGrowth, value: number): number {
  const percent = (growth.factor * value / growth.base - 1) * 100;
  // Floating point leaves dust around a flat portfolio, which must not read as -0.00%.
  return Math.abs(percent) < 1e-7 ? 0 : Math.round(percent * 1e8) / 1e8;
}

/** The same summary with its return measured as growth. */
export function withGrowth(summary: PortfolioSummary, growth: PortfolioGrowth | null | undefined): PortfolioSummary {
  if (!growth || summary.totalValue === null || summary.totalGainPercent === null) return summary;
  return { ...summary, growth, totalGainPercent: growthPercent(growth, summary.totalValue) };
}
