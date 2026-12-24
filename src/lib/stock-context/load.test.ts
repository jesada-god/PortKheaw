import { describe, expect, it, vi } from 'vitest';
import type { PortfolioRecord, PortfolioTransaction } from '@/src/lib/portfolio/types';
import { alertsFor, loadPosition } from './load';

const trade = (id: string, overrides: Partial<PortfolioTransaction>): PortfolioTransaction => ({
  id, portfolioId: 'p', type: 'acquisition', symbol: 'NVDA', quantity: '1', price: '100', amount: '100', fee: '0', broker: null,
  occurredAt: '2026-05-01', note: null, createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z', ...overrides,
} as PortfolioTransaction);
const portfolio = (id: string, transactions: PortfolioTransaction[]) => ({ id, transactions } as PortfolioRecord);
const cash = trade('cash', { type: 'deposit', symbol: null, quantity: null, price: null, amount: '100000', occurredAt: '2026-01-02' });
const none = async () => ({ splits: [], closes: [] });
const tenForOne = async () => ({
  splits: [{ at: '2026-06-10', ratio: 10 }],
  closes: [{ date: '2026-05-01', close: 90 }, { date: '2026-07-01', close: 125 }],
});

describe('loadPosition', () => {
  it('averages one stock across portfolios and spellings', async () => {
    const portfolios = [
      portfolio('a', [cash, trade('1', { symbol: 'BRK-B', quantity: '1', price: '400', amount: '400' })]),
      portfolio('b', [cash, trade('2', { symbol: 'BRK.B', quantity: '3', price: '480', amount: '1440' })]),
    ];
    expect(await loadPosition('BRK.B', portfolios, none))
      .toEqual({ status: 'held', quantity: 4, averageCost: 460, splitApplied: false, splitsChecked: true });
  });

  it('asks for no split history when nothing is held', async () => {
    const splits = vi.fn(none);
    expect(await loadPosition('AAPL', [portfolio('a', [cash, trade('1', {})])], splits)).toEqual({ status: 'none' });
    const sold = trade('2', { type: 'disposal', occurredAt: '2026-05-02', price: '110', amount: '110' });
    expect(await loadPosition('NVDA', [portfolio('a', [cash, trade('1', {}), sold])], splits)).toEqual({ status: 'none' });
    expect(splits).not.toHaveBeenCalled();
  });

  it('applies a split only to the portfolio that did not record it', async () => {
    const buy = { quantity: '1', price: '900', amount: '900' };
    const recorded = trade('split', { type: 'split', quantity: '10', price: '1', amount: null, occurredAt: '2026-06-10' });
    const position = await loadPosition('NVDA', [
      portfolio('recorded', [cash, trade('1', buy), recorded]), portfolio('not-recorded', [cash, trade('2', buy)]),
    ], tenForOne);
    expect(position).toEqual({ status: 'held', quantity: 20, averageCost: 90, splitApplied: true, splitsChecked: true });
  });

  it('gives no cost when a split makes it unknowable', async () => {
    expect(await loadPosition('NVDA', [portfolio('a', [cash, trade('1', { price: '300', amount: '300' })])], tenForOne)).toEqual({ status: 'split-unclear' });
  });

  it('says so when split history could not be read', async () => {
    expect(await loadPosition('NVDA', [portfolio('a', [cash, trade('1', {})])], async () => { throw new Error('down'); }))
      .toMatchObject({ status: 'held', averageCost: 100, splitsChecked: false });
  });
});

describe('alertsFor', () => {
  it('returns only this stock’s price rules', () => {
    const base = { enabled: true, cooldownMinutes: 60, lastEvaluatedAt: null, lastTriggeredAt: null, createdAt: '' };
    expect(alertsFor('NVDA', [
      { ...base, id: '1', symbol: 'NVDA', condition: 'below', targetValue: 100 },
      { ...base, id: '2', symbol: 'NVDA', condition: 'earnings', targetValue: 7 },
      { ...base, id: '3', symbol: 'AAPL', condition: 'below', targetValue: 100 },
    ])).toEqual([{ id: '1', condition: 'below', targetValue: 100, enabled: true }]);
  });
});
