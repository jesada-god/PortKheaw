import { describe, expect, it } from 'vitest';
import { calculatePortfolio } from './calculations';
import { buildLedgerCsv } from './csv-export';
import { previewCsvImport } from './csv-import';
import { buildValueHistory } from './value-history';
import { portfolioSummaryMascotState } from './goal-card';
import { withholdingTaxNote } from './dividend-tax';
import type { PortfolioTransaction, PortfolioTransactionType } from './types';

/*
 * ONE OWNER'S WHOLE YEAR, end to end, through every calculation the portfolio
 * screens read — the closest thing to a signed-in walkthrough that runs on every
 * check without a database or an account. If a change breaks how any step
 * feeds the next, a figure below moves and this fails.
 */
const PORTFOLIO = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
let sequence = 0;
function step(day: string, type: PortfolioTransactionType, values: Partial<PortfolioTransaction> = {}): PortfolioTransaction {
  sequence += 1;
  const stamp = `${day}T03:00:${String(sequence).padStart(2, '0')}.000Z`;
  const usd = {
    normalizedAmountUsd: values.amount ?? null,
    normalizedPriceUsd: values.price ?? null,
    normalizedFeeUsd: values.fee ?? null,
  };
  return {
    id: `t${String(sequence).padStart(3, '0')}`, portfolioId: PORTFOLIO, type, symbol: null, quantity: null, price: null,
    amount: null, fee: null, originalCurrency: 'USD', occurredAt: day, occurredAtTime: stamp, note: null,
    createdAt: stamp, updatedAt: stamp, ...usd, ...values,
  };
}

const year = [
  step('2026-01-05', 'deposit', { amount: '1000' }),
  step('2026-01-06', 'acquisition', { symbol: 'AAPL', quantity: '5', price: '100', fee: '0' }),
  step('2026-02-10', 'disposal', { symbol: 'AAPL', quantity: '2', price: '120', fee: '0' }),
  step('2026-03-01', 'dividend', { amount: '10' }),
  step('2026-03-01', 'fee', { amount: '1.5', note: withholdingTaxNote('AAPL') }),
  step('2026-04-01', 'disposal', { symbol: 'AAPL', quantity: '3', price: '90', fee: '0' }),
];

describe('user journey: deposit → trade → dividend → cash out → new cycle', () => {
  it('ends the first cycle with every figure agreeing', () => {
    const before = calculatePortfolio(year);
    // 1000 − 500 + 240 + 10 − 1.5 + 270
    expect(before.cashBalance).toBe(1018.5);
    expect(before.totalGain).toBe(18.5);
    expect(before.realizedByYear).toEqual([
      { year: '2026', trades: 10, options: 0, dividends: 10, fees: 0, withholdingTax: 1.5, total: 18.5 },
    ]);
    // Sold out but still holding the result: Kheaw is not the empty laptop.
    expect(portfolioSummaryMascotState({ ...before, todayChange: 0, todayChangePercent: 0 }).emptyPortfolio).toBeFalsy();

    const cashedOut = calculatePortfolio([...year, step('2026-04-02', 'withdrawal', { amount: '1018.5' })]);
    expect(cashedOut.cycles).toEqual([expect.objectContaining({ gain: 18.5, peak: 1000 })]);
    expect(cashedOut.totalGain).toBe(0);
  });

  it('starts the next cycle from the new money only', () => {
    const ledger = [
      ...year,
      step('2026-04-02', 'withdrawal', { amount: '1018.5' }),
      step('2026-05-01', 'deposit', { amount: '500' }),
      step('2026-05-02', 'acquisition', { symbol: 'MSFT', quantity: '1', price: '400', fee: '0' }),
    ];
    const summary = calculatePortfolio(ledger, { MSFT: 440 });
    expect(summary.totalGain).toBe(40);
    expect(summary.totalGainPercent).toBe(8);
    expect(summary.previousCyclesGain).toBe(18.5);

    const history = buildValueHistory({
      ledgers: [ledger],
      closes: { AAPL: [{ date: '2026-01-06', close: 100 }], MSFT: [{ date: '2026-05-02', close: 440 }] },
      dates: ['2026-01-05', '2026-05-02'],
    });
    expect(history.points.map((point) => point.value)).toEqual([1000, 540]);

    // Export, then read the file back: every stock and cash row survives.
    const csv = buildLedgerCsv({ transactions: ledger, portfolioNames: { [PORTFOLIO]: 'พอร์ตหลัก' }, timeZone: 'Asia/Bangkok' });
    const reimported = previewCsvImport({ text: csv, portfolioId: PORTFOLIO, timezone: 'Asia/Bangkok' });
    expect(reimported.fileError).toBeNull();
    expect(reimported.rows.filter((row) => row.error === null)).toHaveLength(ledger.length);
  });
});
