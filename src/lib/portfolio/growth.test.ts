import { describe, expect, it } from 'vitest';
import { aggregatePortfolioSummaries } from './aggregate';
import { calculatePortfolio } from './calculations';
import { currentCycle, growthPercent, portfolioGrowth, withGrowth, type FlowPrice } from './growth';
import { revaluePortfolioSummary } from './live';
import type { PortfolioTransaction, PortfolioTransactionType } from './types';

let sequence = 0;
function tx(day: string, type: PortfolioTransactionType, values: Partial<PortfolioTransaction> = {}): PortfolioTransaction {
  sequence += 1;
  const at = `${day}T15:00:${String(sequence % 60).padStart(2, '0')}.000Z`;
  const created = new Date(Date.UTC(2026, 0, 1) + sequence * 1000).toISOString();
  return {
    id: String(sequence).padStart(5, '0'), portfolioId: 'p', type, symbol: null, quantity: null, price: null, amount: null, fee: '0',
    originalCurrency: 'USD', occurredAt: day, occurredAtTime: at, note: null, createdAt: created, updatedAt: created, ...values,
  };
}
const cash = (day: string, type: 'deposit' | 'withdrawal', amount: string) => tx(day, type, { amount });
const trade = (day: string, type: 'acquisition' | 'disposal' | 'initial_position', symbol: string, quantity: string, price: string, amount: string | null = null) =>
  tx(day, type, { symbol, quantity, price, amount });
const day = (transaction: PortfolioTransaction) => transaction.occurredAt;
const at = (table: Record<string, number>): FlowPrice => (instrument, moment) => table[`${instrument}|${moment}`] ?? null;

function percent(ledger: PortfolioTransaction[], now: Record<string, number>, past: Record<string, number> = {}) {
  const summary = calculatePortfolio(ledger, now);
  return withGrowth(summary, portfolioGrowth([currentCycle(ledger, summary)], day, at(past))).totalGainPercent;
}

const start = () => [cash('2026-10-01', 'deposit', '8000'), trade('2026-10-01', 'acquisition', 'AMD', '12', '150')];

describe('growth without deposits and withdrawals', () => {
  const past = { 'AMD|2026-12-01': 481.1 };

  it('is the plain return while money went in once', () => {
    expect(percent(start(), { AMD: 481.1 })).toBeCloseTo(calculatePortfolio(start(), { AMD: 481.1 }).totalGainPercent!, 6);
  });

  it('does not move when money goes in, comes out, or does both', () => {
    const before = percent(start(), { AMD: 481.1 })!;
    expect(before).toBeCloseTo(49.665, 3);
    const deposit = cash('2026-12-01', 'deposit', '2000');
    const withdrawal = cash('2026-12-01', 'withdrawal', '2000');
    expect(percent([...start(), deposit], { AMD: 481.1 }, past)).toBeCloseTo(before, 6);
    expect(percent([...start(), withdrawal], { AMD: 481.1 }, past)).toBeCloseTo(before, 6);
    expect(percent([...start(), deposit, cash('2026-12-01', 'withdrawal', '2000')], { AMD: 481.1 }, past)).toBeCloseTo(before, 6);
    // The gain in money was never touched by either.
    expect(calculatePortfolio([...start(), deposit], { AMD: 481.1 }).totalGain).toBe(calculatePortfolio(start(), { AMD: 481.1 }).totalGain);
  });

  it('goes on growing from the new amount afterwards', () => {
    // +10% on 1,000, then 1,100 more goes in at that level, then the whole 2,200 gains 10%.
    const ledger = [
      cash('2026-10-01', 'deposit', '1000'), trade('2026-10-01', 'acquisition', 'AAPL', '10', '100'),
      cash('2026-11-02', 'deposit', '1100'), trade('2026-11-02', 'acquisition', 'AAPL', '10', '110'),
    ];
    expect(percent(ledger, { AAPL: 121 }, { 'AAPL|2026-11-02': 110 })).toBeCloseTo(21, 6);
  });

  it('can be good growth beside a loss in money, and says both', () => {
    const ledger = [
      cash('2026-10-01', 'deposit', '100'), trade('2026-10-01', 'acquisition', 'AAPL', '1', '100'),
      cash('2026-11-02', 'deposit', '9800'), trade('2026-11-02', 'acquisition', 'AAPL', '49', '200'),
    ];
    const past = { 'AAPL|2026-11-02': 200 };
    expect(calculatePortfolio(ledger, { AAPL: 180 }).totalGain).toBe(-900);
    expect(percent(ledger, { AAPL: 180 }, past)).toBeCloseTo(80, 6);
  });

  it('uses the last traded price when a day has no close', () => {
    const ledger = [
      cash('2026-10-01', 'deposit', '1000'), trade('2026-10-01', 'acquisition', 'AAPL', '10', '100'),
      cash('2026-11-02', 'deposit', '1000'),
    ];
    // Valued at 100 on the day: all of the later gain is counted on 2,000.
    expect(percent(ledger, { AAPL: 120 })).toBeCloseTo(10, 6);
  });

  it('measures trades entered ahead of the first deposit on that deposit', () => {
    const ledger = [trade('2026-10-01', 'acquisition', 'AAPL', '10', '100'), cash('2026-10-02', 'deposit', '1000')];
    expect(percent(ledger, { AAPL: 120 })).toBeCloseTo(20, 6);
  });

  it('brings an imported position in at its cost', () => {
    expect(percent([trade('2026-10-01', 'initial_position', 'AAPL', '10', '100', '0')], { AAPL: 150 })).toBeCloseTo(50, 6);
  });

  it('follows a split without a jump', () => {
    const ledger = [
      cash('2026-10-01', 'deposit', '1000'), trade('2026-10-01', 'acquisition', 'NVDA', '1', '1000'),
      tx('2026-10-15', 'split', { symbol: 'NVDA', quantity: '10', price: '1' }),
      cash('2026-11-02', 'deposit', '500'),
    ];
    expect(percent(ledger, { NVDA: 120 }, { 'NVDA|2026-11-02': 120 })).toBeCloseTo(20, 6);
  });

  it('starts again at zero once a portfolio was emptied', () => {
    const ledger = [
      cash('2026-10-01', 'deposit', '1000'), trade('2026-10-01', 'acquisition', 'AAPL', '10', '100'),
      trade('2026-10-05', 'disposal', 'AAPL', '10', '120'), cash('2026-10-06', 'withdrawal', '1200'),
      cash('2026-11-02', 'deposit', '500'),
    ];
    expect(percent(ledger, {})).toBe(0);
  });

  it('values an open contract at that day’s mark, or at what is still tied up in it', () => {
    const option = {
      contractSymbol: 'NVDA270115C00200000', underlyingSymbol: 'NVDA', optionKind: 'call' as const, optionSide: 'long' as const,
      strikePrice: '200', expirationDate: '2027-01-15', multiplier: '100',
    };
    const ledger = [
      cash('2026-10-01', 'deposit', '1000'),
      tx('2026-10-01', 'buy_to_open', { ...option, quantity: '1', price: '5' }),
      cash('2026-11-02', 'deposit', '1000'),
    ];
    // 500 cash and a contract worth 700: +20% locked in, 2,200 after the deposit.
    expect(portfolioGrowth([ledger], day, at({ 'NVDA270115C00200000|2026-11-02': 7 }))).toEqual({ factor: 1.2, base: 2200 });
    expect(portfolioGrowth([ledger], day, at({}))).toEqual({ factor: 1, base: 2000 });
  });

  it('keeps the simple percentage when there is nothing to measure from', () => {
    const summary = calculatePortfolio([]);
    expect(portfolioGrowth([[]], day, at({}))).toBeNull();
    expect(withGrowth(summary, null)).toBe(summary);
  });
});

describe('several portfolios read as one', () => {
  const first = () => [cash('2026-10-01', 'deposit', '1000'), trade('2026-10-01', 'acquisition', 'AAPL', '10', '100')];
  const past = { 'AAPL|2026-11-02': 150 };
  const together = (ledgers: PortfolioTransaction[][]) => {
    const summaries = ledgers.map((ledger) => calculatePortfolio(ledger, { AAPL: 150 }));
    return withGrowth(aggregatePortfolioSummaries(summaries), portfolioGrowth(ledgers, day, at(past))).totalGainPercent;
  };

  it('does not move when money lands in just one of them', () => {
    expect(together([first(), []])).toBeCloseTo(50, 6);
    expect(together([first(), [cash('2026-11-02', 'deposit', '5000')]])).toBeCloseTo(50, 6);
  });

  it('does not move when shares or cash change portfolio', () => {
    const leg = { symbol: 'AAPL', quantity: '4', transferId: 't1', transferCostBasisUsd: '400' };
    expect(together([
      [...first(), tx('2026-11-02', 'transfer_out', leg)],
      [tx('2026-11-02', 'transfer_in', leg)],
    ])).toBeCloseTo(50, 6);
    expect(together([
      [cash('2026-10-01', 'deposit', '500'), ...first(), tx('2026-11-02', 'transfer_out', { amount: '300', transferId: 't2' })],
      [tx('2026-11-02', 'transfer_in', { amount: '300', transferId: 't2' })],
    ])).toBeCloseTo(100 / 3, 6);
  });
});

describe('live prices', () => {
  it('move the percentage exactly as a fresh calculation would', () => {
    const ledger = [...start(), cash('2026-12-01', 'deposit', '2000')];
    const growth = portfolioGrowth([ledger], day, at({ 'AMD|2026-12-01': 481.1 }))!;
    const rendered = withGrowth(calculatePortfolio(ledger, { AMD: { price: 481.1, previousClose: 480 } }), growth);
    const moved = revaluePortfolioSummary(rendered, new Map([['AMD', { price: 500, prevClose: 480 }]]));
    expect(moved.totalGainPercent).toBeCloseTo(growthPercent(growth, calculatePortfolio(ledger, { AMD: 500 }).totalValue!), 6);
    expect(moved.totalGainPercent).not.toBe(rendered.totalGainPercent);
  });
});
