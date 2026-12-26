import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const loadSessionCloses = vi.fn();
const getHistoricalPrices = vi.fn();
vi.mock('@/src/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('@/src/lib/market-data', () => ({ getHistoricalMarketDataService: () => ({ getHistoricalPrices }) }));
vi.mock('@/src/lib/market-data/daily-snapshot', () => ({ loadSessionCloses: (...input: unknown[]) => loadSessionCloses(...input) }));
vi.mock('@/src/lib/shared-daily-cache', () => ({ onceAcrossServers: (_key: string[], load: () => Promise<unknown>) => load() }));

import { flowMoment, loadPortfolioGrowth } from './growth-service';
import { growthPercent } from './growth';
import type { PortfolioRecord, PortfolioTransaction } from './types';

let sequence = 0;
function tx(at: string, values: Partial<PortfolioTransaction>): PortfolioTransaction {
  sequence += 1;
  return {
    id: String(sequence).padStart(4, '0'), portfolioId: 'p', type: 'deposit', symbol: null, quantity: null, price: null, amount: null, fee: '0',
    originalCurrency: 'USD', occurredAt: at.slice(0, 10), occurredAtTime: at, note: null, createdAt: at, updatedAt: at, ...values,
  };
}
const portfolio = (transactions: PortfolioTransaction[]) => ({ id: 'p', name: 'p', type: 'STOCK', transactions } as unknown as PortfolioRecord);
// Tuesday 2026-12-22, 12:00 in New York; Monday's session is the last finished one.
const now = new Date('2026-12-22T17:00:00.000Z');
const opening = () => [
  tx('2026-10-01T15:00:00.000Z', { amount: '1000' }),
  tx('2026-10-01T15:01:00.000Z', { type: 'acquisition', symbol: 'AAPL', quantity: '10', price: '100' }),
];
const load = (transactions: PortfolioTransaction[]) => loadPortfolioGrowth({
  portfolios: [portfolio(transactions)], marketPrices: { AAPL: { price: 130 } }, optionQuotes: {}, now,
});

beforeEach(() => {
  loadSessionCloses.mockReset().mockResolvedValue(new Map());
  getHistoricalPrices.mockReset().mockRejectedValue(new Error('down'));
});

describe('which close values a movement of money', () => {
  const moment = (at: string) => flowMoment(tx(at, {}), '2026-12-21');
  it('is that session’s, the one before ahead of the bell, and Friday’s for a past weekend', () => {
    expect(moment('2026-12-17T18:00:00.000Z')).toBe('2026-12-17');
    expect(moment('2026-12-17T13:00:00.000Z')).toBe('2026-12-16');
    expect(moment('2026-12-19T18:00:00.000Z')).toBe('2026-12-18');
  });
  it('is the price on screen while the session has not finished', () => {
    expect(moment('2026-12-22T16:00:00.000Z')).toBe('now');
  });
});

describe('loading growth', () => {
  it('asks for nothing when money went in once', async () => {
    const result = await load(opening());
    expect(growthPercent(result.byPortfolio.p!, 1300)).toBeCloseTo(30, 6);
    expect(loadSessionCloses).not.toHaveBeenCalled();
    expect(getHistoricalPrices).not.toHaveBeenCalled();
  });

  it('keeps the percentage still for a deposit made just now', async () => {
    const result = await load([...opening(), tx('2026-12-22T16:00:00.000Z', { amount: '5000' })]);
    expect(growthPercent(result.byPortfolio.p!, 6300)).toBeCloseTo(30, 6);
    expect(growthPercent(result.aggregate!, 6300)).toBeCloseTo(30, 6);
    expect(loadSessionCloses).not.toHaveBeenCalled();
  });

  it('reads the stored close of an earlier day', async () => {
    loadSessionCloses.mockResolvedValue(new Map([['AAPL|2026-12-17', 120]]));
    const result = await load([...opening(), tx('2026-12-17T18:00:00.000Z', { amount: '1200' })]);
    expect(result.byPortfolio.p).toEqual({ factor: 1.2, base: 2400 });
    expect(getHistoricalPrices).not.toHaveBeenCalled();
  });

  it('falls back to provider history, then to the ledger, without failing', async () => {
    const ledger = [...opening(), tx('2026-11-02T18:00:00.000Z', { amount: '1000' })];
    getHistoricalPrices.mockResolvedValue({ data: { prices: [{ date: '2026-10-30', close: 105 }, { date: '2026-11-02', close: 110 }, { date: '2026-11-03', close: 1 }] } });
    expect((await load(ledger)).byPortfolio.p!.factor).toBeCloseTo(1.1, 9);
    getHistoricalPrices.mockRejectedValue(new Error('down'));
    expect((await load(ledger)).byPortfolio.p).toEqual({ factor: 1, base: 2000 });
  });

  it('puts an adjusted close back into the shares of its own day', async () => {
    getHistoricalPrices.mockResolvedValue({ data: { prices: [{ date: '2026-11-02', close: 11 }] } });
    const result = await load([
      ...opening(),
      tx('2026-11-02T18:00:00.000Z', { amount: '1000' }),
      tx('2026-12-01T18:00:00.000Z', { type: 'split', symbol: 'AAPL', quantity: '10', price: '1' }),
    ]);
    expect(result.byPortfolio.p!.factor).toBeCloseTo(1.1, 9);
  });
});
