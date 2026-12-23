import { describe, expect, it } from 'vitest';
import { calculatePortfolio } from './calculations';
import { aggregatePortfolioSummaries } from './aggregate';
import type { PortfolioTransaction, PortfolioTransactionType } from './types';

let sequence = 0;
function tx(type: PortfolioTransactionType, values: Partial<PortfolioTransaction> = {}): PortfolioTransaction {
  sequence += 1;
  const stamp = `2026-07-01T00:${String(Math.floor(sequence / 60) % 60).padStart(2, '0')}:${String(sequence % 60).padStart(2, '0')}.000Z`;
  return {
    id: String(sequence).padStart(4, '0'),
    portfolioId: 'p1',
    type,
    symbol: null,
    quantity: null,
    price: null,
    amount: null,
    fee: null,
    originalCurrency: 'USD',
    occurredAt: '2026-07-01',
    occurredAtTime: stamp,
    note: null,
    createdAt: stamp,
    updatedAt: stamp,
    ...values,
  };
}
const cash = (type: 'deposit' | 'withdrawal', amount: string) => tx(type, { amount, normalizedAmountUsd: amount });
const trade = (type: 'acquisition' | 'disposal', quantity: string, price: string) =>
  tx(type, { symbol: 'AAPL', quantity, price, fee: '0', normalizedPriceUsd: price, normalizedFeeUsd: '0' });

/** Deposit 1,000, buy 10 AAPL at 100, sell all 10 at 120: +200 realized, 1,200 cash. */
const soldOut = () => [cash('deposit', '1000'), trade('acquisition', '10', '100'), trade('disposal', '10', '120')];

describe('investment cycles: the return after a portfolio is sold out', () => {
  it('keeps the realized profit while the cash is still in the portfolio', () => {
    expect(calculatePortfolio(soldOut())).toMatchObject({
      holdings: [], totalValue: 1200, totalGain: 200, totalGainPercent: 20, previousCyclesGain: 0, cycleStartedAt: null,
    });
  });

  it('does not inflate the percentage when money is withdrawn', () => {
    const result = calculatePortfolio([...soldOut(), cash('withdrawal', '700')]);
    expect(result).toMatchObject({ totalValue: 500, totalGain: 200, totalGainPercent: 20 });
  });

  it('starts a new cycle once the portfolio is emptied, so fresh money starts at 0%', () => {
    const emptied = calculatePortfolio([...soldOut(), cash('withdrawal', '1200')]);
    expect(emptied).toMatchObject({ totalValue: 0, totalGain: 0, totalGainPercent: null, previousCyclesGain: 200 });
    expect(emptied.cycleStartedAt).not.toBeNull();

    const fresh = calculatePortfolio([...soldOut(), cash('withdrawal', '1200'), cash('deposit', '500')]);
    expect(fresh).toMatchObject({ totalValue: 500, totalGain: 0, totalGainPercent: 0, previousCyclesGain: 200, returnBasis: 500 });
    // Lifetime accounting is untouched: realized gain and net deposits still tell the whole story.
    expect(fresh).toMatchObject({ realizedGain: 200, netDepositedCapital: 300 });
  });

  it('measures the new cycle on its own trades', () => {
    const result = calculatePortfolio([
      ...soldOut(), cash('withdrawal', '1200'),
      cash('deposit', '500'), trade('acquisition', '5', '100'),
    ], { AAPL: 110 });
    expect(result).toMatchObject({ totalValue: 550, totalGain: 50, totalGainPercent: 10 });
  });

  it('does not start a new cycle while shares are still held', () => {
    const result = calculatePortfolio([
      cash('deposit', '1000'), trade('acquisition', '10', '100'), cash('withdrawal', '0'),
    ], { AAPL: 120 });
    expect(result).toMatchObject({ totalGain: 200, totalGainPercent: 20, cycleStartedAt: null });
  });

  it('aggregates cycle gains over cycle capital', () => {
    const first = calculatePortfolio([...soldOut(), cash('withdrawal', '1200'), cash('deposit', '500')]);
    const second = calculatePortfolio([cash('deposit', '1000'), trade('acquisition', '10', '100')], { AAPL: 110 });
    expect(aggregatePortfolioSummaries([first, second])).toMatchObject({
      totalGain: 100, returnBasis: 1500, previousCyclesGain: 200,
    });
    expect(aggregatePortfolioSummaries([first, second]).totalGainPercent).toBeCloseTo(6.6667, 3);
  });
});

describe('น้ำหนักในพอร์ต counts the whole portfolio', () => {
  it('measures a holding against cash and shares together', () => {
    const result = calculatePortfolio([cash('deposit', '10000'), trade('acquisition', '10', '100')], { AAPL: 100 });
    expect(result.holdings[0].allocation).toBeCloseTo(10, 6);
  });
});

describe('ประวัติรอบการลงทุน and the yearly realized summary', () => {
  it('lists each closed cycle with its own gain', () => {
    const summary = calculatePortfolio([
      ...soldOut(), cash('withdrawal', '1200'),
      cash('deposit', '500'), trade('acquisition', '5', '100'), trade('disposal', '5', '90'), cash('withdrawal', '450'),
      cash('deposit', '300'),
    ]);
    expect(summary.cycles).toHaveLength(2);
    expect(summary.cycles!.map((cycle) => [cycle.gain, cycle.peak])).toEqual([[200, 1000], [-50, 500]]);
    expect(summary.cycles![1].startedAt).toBe(summary.cycles![0].endedAt);
    expect(summary.previousCyclesGain).toBe(150);
  });

  it('books sales, dividends, fees and withheld tax to their year', () => {
    const summary = calculatePortfolio([
      cash('deposit', '1000'),
      trade('acquisition', '10', '100'),
      tx('disposal', { symbol: 'AAPL', quantity: '5', price: '120', fee: '0', normalizedPriceUsd: '120', normalizedFeeUsd: '0', occurredAt: '2027-02-01', occurredAtTime: '2027-02-01T03:00:00.000Z' }),
      tx('dividend', { amount: '10', normalizedAmountUsd: '10', symbol: 'AAPL' }),
      tx('fee', { amount: '1.5', normalizedAmountUsd: '1.5', note: 'ภาษีปันผลหัก ณ ที่จ่าย (AAPL)' }),
      tx('fee', { amount: '2', normalizedAmountUsd: '2', note: 'ค่าธรรมเนียมรายเดือน' }),
    ]);
    expect(summary.realizedByYear).toEqual([
      { year: '2027', trades: 100, options: 0, dividends: 0, fees: 0, withholdingTax: 0, total: 100 },
      { year: '2026', trades: 0, options: 0, dividends: 10, fees: 2, withholdingTax: 1.5, total: 6.5 },
    ]);
    const combined = aggregatePortfolioSummaries([summary, summary]);
    expect(combined.realizedByYear?.[0]).toMatchObject({ year: '2027', trades: 200, total: 200 });
  });
});
