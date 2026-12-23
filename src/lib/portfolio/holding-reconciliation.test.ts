import { describe, expect, it } from 'vitest';
import { planHoldingReconciliation } from './holding-reconciliation';
import { calculatePortfolio } from './calculations';
import type { PortfolioTransaction, PortfolioTransactionType } from './types';

let sequence = 0;
function tx(type: PortfolioTransactionType, values: Partial<PortfolioTransaction> = {}): PortfolioTransaction {
  sequence += 1;
  const stamp = `2026-07-01T00:00:${String(sequence % 60).padStart(2, '0')}.000Z`;
  return {
    id: String(sequence).padStart(4, '0'), portfolioId: 'p1', type, symbol: null, quantity: null, price: null,
    amount: null, fee: null, originalCurrency: 'USD', occurredAt: '2026-07-01', occurredAtTime: stamp, note: null,
    createdAt: stamp, updatedAt: stamp, ...values,
  };
}
const held = { currentQuantity: 10, currentAverageCost: 100 };

describe('planHoldingReconciliation — แก้ให้ตรงกับโบรก', () => {
  it('adds missing shares as an import priced so the average lands on the broker’s', () => {
    const plan = planHoldingReconciliation({ ...held, targetQuantity: 15, targetAverageCost: 110, salePrice: null });
    expect(plan).toMatchObject({ ok: true, type: 'initial_position', quantity: '5', price: '130', averageMatches: true });

    // Replaying the planned row through the real ledger lands on the broker's numbers.
    const result = calculatePortfolio([
      tx('deposit', { amount: '1000', normalizedAmountUsd: '1000' }),
      tx('acquisition', { symbol: 'AAPL', quantity: '10', price: '100', fee: '0' }),
      tx('initial_position', { symbol: 'AAPL', quantity: '5', price: '130', fee: '0', amount: '0' }),
    ], { AAPL: 130 });
    expect(result.holdings[0]).toMatchObject({ quantity: 15, averageCost: 110 });
    expect(result.cashBalance).toBe(0);
  });

  it('keeps the average when none is given', () => {
    expect(planHoldingReconciliation({ ...held, targetQuantity: 12, targetAverageCost: null, salePrice: null }))
      .toMatchObject({ ok: true, type: 'initial_position', quantity: '2', price: '100' });
  });

  it('records extra shares as sold at the given price', () => {
    expect(planHoldingReconciliation({ ...held, targetQuantity: 4, targetAverageCost: null, salePrice: 120 }))
      .toMatchObject({ ok: true, type: 'disposal', quantity: '6', price: '120', resultingAverageCost: 100 });
    expect(planHoldingReconciliation({ ...held, targetQuantity: 4, targetAverageCost: null, salePrice: null }))
      .toMatchObject({ ok: false, code: 'price-needed' });
  });

  it('says so when only the average differs, instead of faking a trade', () => {
    expect(planHoldingReconciliation({ ...held, targetQuantity: 10, targetAverageCost: 90, salePrice: 120 }))
      .toMatchObject({ ok: false, code: 'average-only' });
    expect(planHoldingReconciliation({ ...held, targetQuantity: 10, targetAverageCost: null, salePrice: 120 }))
      .toMatchObject({ ok: false, code: 'no-change' });
  });

  it('flags an unreachable lower average rather than writing a negative price', () => {
    const plan = planHoldingReconciliation({ ...held, targetQuantity: 11, targetAverageCost: 50, salePrice: null });
    expect(plan).toMatchObject({ ok: true, type: 'initial_position', price: '50', averageMatches: false });
  });

  it('rejects nonsense input', () => {
    expect(planHoldingReconciliation({ ...held, targetQuantity: -1, targetAverageCost: null, salePrice: null }))
      .toMatchObject({ ok: false, code: 'invalid' });
    expect(planHoldingReconciliation({ ...held, targetQuantity: Number.NaN, targetAverageCost: null, salePrice: null }))
      .toMatchObject({ ok: false, code: 'invalid' });
  });
});
