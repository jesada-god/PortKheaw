import { describe, expect, it } from 'vitest';
import { buildValueHistory, valueHistorySymbols } from './value-history';
import type { PortfolioTransaction, PortfolioTransactionType } from './types';

let sequence = 0;
function tx(type: PortfolioTransactionType, day: string, values: Partial<PortfolioTransaction> = {}): PortfolioTransaction {
  sequence += 1;
  const stamp = `${day}T10:00:${String(sequence % 60).padStart(2, '0')}.000Z`;
  return {
    id: String(sequence).padStart(4, '0'), portfolioId: 'p1', type, symbol: null, quantity: null, price: null,
    amount: null, fee: null, originalCurrency: 'USD', occurredAt: day, occurredAtTime: stamp, note: null,
    createdAt: stamp, updatedAt: stamp, ...values,
  };
}

const ledger = [
  tx('deposit', '2026-03-02', { amount: '1000' }),
  tx('acquisition', '2026-03-03', { symbol: 'AAPL', quantity: '10', price: '100', fee: '0' }),
  tx('deposit', '2026-03-05', { amount: '500' }),
];
const closes = { AAPL: [
  { date: '2026-03-02', close: 99 }, { date: '2026-03-03', close: 100 },
  { date: '2026-03-04', close: 110 }, { date: '2026-03-05', close: 120 },
] };

describe('มูลค่าพอร์ตย้อนหลัง', () => {
  it('lists every share the ledger touched', () => {
    expect(valueHistorySymbols([ledger])).toEqual(['AAPL']);
  });

  it('replays the ledger to each close and separates deposits from growth', () => {
    const { points } = buildValueHistory({ ledgers: [ledger], closes, dates: ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'] });
    expect(points).toEqual([
      { date: '2026-03-02', value: 1000, invested: 1000 },
      { date: '2026-03-03', value: 1000, invested: 1000 },
      { date: '2026-03-04', value: 1100, invested: 1000 },
      { date: '2026-03-05', value: 1700, invested: 1500 },
    ]);
  });

  it('carries the last close over a missing day and leaves a gap before any close exists', () => {
    const { points } = buildValueHistory({
      ledgers: [ledger],
      closes: { AAPL: [{ date: '2026-03-04', close: 110 }] },
      dates: ['2026-03-03', '2026-03-04', '2026-03-05'],
    });
    expect(points.map((point) => point.value)).toEqual([null, 1100, 1600]);
  });

  it('sums several portfolios day by day', () => {
    const other = [tx('deposit', '2026-03-04', { amount: '200' })];
    const { points } = buildValueHistory({ ledgers: [ledger, other], closes, dates: ['2026-03-04'] });
    expect(points[0]).toEqual({ date: '2026-03-04', value: 1300, invested: 1200 });
  });
});

describe('มูลค่าพอร์ตย้อนหลัง with open contracts', () => {
  it('values an open contract at its remaining cost instead of dropping the premium', () => {
    const withOption = [
      tx('deposit', '2026-03-02', { amount: '1000' }),
      tx('buy_to_open', '2026-03-03', {
        quantity: '1', price: '2', normalizedPriceUsd: '2', fee: '0', normalizedFeeUsd: '0',
        underlyingSymbol: 'RKLB', contractSymbol: 'RKLB260821C00070000', optionKind: 'call', optionSide: 'long',
        strikePrice: '70', expirationDate: '2026-08-21', multiplier: '100',
      }),
    ];
    const history = buildValueHistory({ ledgers: [withOption], closes: {}, dates: ['2026-03-02', '2026-03-03'] });
    expect(history.points.map((point) => point.value)).toEqual([1000, 1000]);
    expect(history.optionsAtCost).toBe(true);
  });
});

describe('มูลค่าพอร์ตย้อนหลัง across a split', () => {
  it('reads split-adjusted closes in post-split shares, so the split is not a fall', () => {
    const split = [
      tx('deposit', '2026-03-02', { amount: '1000' }),
      tx('acquisition', '2026-03-02', { symbol: 'NVDA', quantity: '1', price: '1000', fee: '0' }),
      tx('split', '2026-03-04', { symbol: 'NVDA', quantity: '10', price: '1' }),
    ];
    // Adjusted series: the pre-split close already reads as a tenth.
    const nvda = [{ date: '2026-03-03', close: 100 }, { date: '2026-03-04', close: 101 }];
    const { points } = buildValueHistory({ ledgers: [split], closes: { NVDA: nvda }, dates: ['2026-03-03', '2026-03-04'] });
    expect(points.map((point) => point.value)).toEqual([1000, 1010]);
  });
});
