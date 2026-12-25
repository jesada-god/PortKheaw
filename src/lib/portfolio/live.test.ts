import { describe, expect, it } from 'vitest';
import { aggregatePortfolioSummaries } from './aggregate';
import { calculatePortfolio } from './calculations';
import { revaluePortfolioSummary, withLiveInputs } from './live';
import type { MarketPriceInput, PortfolioTransaction, PortfolioTransactionType } from './types';

let sequence = 0;
function tx(type: PortfolioTransactionType, values: Partial<PortfolioTransaction>): PortfolioTransaction {
  sequence += 1;
  const at = `2026-07-01T00:00:${String(sequence % 60).padStart(2, '0')}.000Z`;
  return {
    id: String(sequence).padStart(3, '0'), portfolioId: 'p', type, symbol: null, quantity: null, price: null, amount: null,
    fee: null, originalCurrency: 'USD', occurredAt: '2026-07-01', occurredAtTime: at, note: null, createdAt: at, updatedAt: at, ...values,
  };
}
const cash = (amount: string) => tx('deposit', { amount, normalizedAmountUsd: amount });
const buy = (symbol: string, quantity: string, price: string) =>
  tx('acquisition', { symbol, quantity, price, normalizedPriceUsd: price, fee: '1.25', normalizedFeeUsd: '1.25' });

const LEDGERS = [
  [cash('10000'), buy('AAPL', '3.33333333', '210.17'), buy('NVDA', '12', '98.4'), buy('BTC-USD', '0.01234567', '61234.5')],
  [cash('500'), buy('AAPL', '1.5', '200')],
];
const RENDERED: Record<string, MarketPriceInput> = {
  AAPL: { price: 333.42999267578125, previousClose: 330.1 },
  NVDA: { price: 141.83, previousClose: 140.80999755859375 },
  'BTC-USD': { price: 90123.45, previousClose: 89000.12 },
};
const total = (prices: Record<string, MarketPriceInput>, session: 'OPEN' | 'CLOSED' = 'OPEN') =>
  aggregatePortfolioSummaries(LEDGERS.map((ledger) => calculatePortfolio(ledger, prices, {}, undefined, session)));
const live = (prices: Record<string, [number, number]>) =>
  new Map(Object.entries(prices).map(([symbol, [price, prevClose]]) => [symbol, { price, prevClose, asOf: null }]));
const MONEY = ['totalValue', 'marketValue', 'equityMarketValue', 'unrealizedGain', 'totalGain', 'totalGainPercent', 'todayChange', 'todayChangePercent'] as const;

function expectSame(actual: ReturnType<typeof total>, expected: ReturnType<typeof total>) {
  for (const key of MONEY) expect(actual[key], key).toBeCloseTo(expected[key]!, 5);
  expect(actual.todayChangeSource).toBe(expected.todayChangeSource);
  for (const holding of expected.holdings) {
    const same = actual.holdings.find((item) => item.symbol === holding.symbol && item.quantity === holding.quantity)!;
    expect(same.marketValue).toBeCloseTo(holding.marketValue!, 5);
    expect(same.todayChange).toBeCloseTo(holding.todayChange!, 5);
    expect(same.todayChangePercent).toBeCloseTo(holding.todayChangePercent!, 5);
  }
}

describe('revaluePortfolioSummary', () => {
  it('lands on the figures the ledger gives at the same prices, for any of them moving', () => {
    for (const moved of [
      live({ AAPL: [301.119999, 330.1] }),
      live({ AAPL: [350.5, 333.43], NVDA: [120.0101, 141.83], 'BTC-USD': [70000.99, 90000] }),
    ]) expectSame(revaluePortfolioSummary(total(RENDERED), moved), total(withLiveInputs(RENDERED, moved)));
  });

  it('leaves a move taken from a dated close with its date, and still moves the value', () => {
    const rendered = { ...RENDERED, 'BTC-USD': { ...RENDERED['BTC-USD']!, daySnapshot: { date: '2026-12-24', close: 90000, prevClose: 89000 } } };
    const moved = live({ 'BTC-USD': [95000, 90000] });
    expectSame(revaluePortfolioSummary(total(rendered, 'CLOSED'), moved), total(withLiveInputs(rendered, moved), 'CLOSED'));
  });

  it('never turns a total with a missing price into a finished one', () => {
    const partial = total({ AAPL: RENDERED.AAPL!, 'BTC-USD': RENDERED['BTC-USD']! });
    const result = revaluePortfolioSummary(partial, live({ AAPL: [350, 330], NVDA: [150, 140] }));
    expect(result).toMatchObject({ totalValue: null, todayChange: null, hasMissingPrices: true });
    expect(result.holdings.find((holding) => holding.symbol === 'NVDA')!.marketValue).toBeNull();
  });

  it('returns the same object when nothing it holds has moved', () => {
    const summary = total(RENDERED);
    expect(revaluePortfolioSummary(summary, live({ TSLA: [1, 2] }))).toBe(summary);
  });
});

it('marks a moved input as fresh and leaves the others alone', () => {
  const inputs = { AAPL: { ...RENDERED.AAPL!, stale: true, asOf: 'old' }, NVDA: RENDERED.NVDA! };
  const result = withLiveInputs(inputs, new Map([['AAPL', { price: 350, prevClose: 330, asOf: 'new' }]]));
  expect(result.AAPL).toMatchObject({ price: 350, previousClose: 330, stale: false, asOf: 'new' });
  expect(result.NVDA).toBe(inputs.NVDA);
});
