import { describe, expect, it } from 'vitest';
import { buildLedgerCsv, csvCell } from './csv-export';
import { parseCsv, previewCsvImport } from './csv-import';
import type { PortfolioTransaction, PortfolioTransactionType } from './types';

const PORTFOLIO = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
let sequence = 0;
function tx(type: PortfolioTransactionType, values: Partial<PortfolioTransaction>): PortfolioTransaction {
  sequence += 1;
  const stamp = `2026-03-0${sequence}T03:30:00.000Z`;
  return {
    id: String(sequence), portfolioId: PORTFOLIO, type, symbol: null, quantity: null, price: null, amount: null, fee: null,
    originalCurrency: 'USD', occurredAt: stamp.slice(0, 10), occurredAtTime: stamp, note: null, createdAt: stamp, updatedAt: stamp,
    ...values,
  };
}

describe('ส่งออกเป็น CSV', () => {
  const ledger = [
    tx('deposit', { amount: '1000', normalizedAmountUsd: '1000' }),
    tx('acquisition', { symbol: 'AAPL', quantity: '5', price: '180.5', fee: '1', normalizedPriceUsd: '180.5', normalizedFeeUsd: '1' }),
    tx('dividend', { amount: '1.2', normalizedAmountUsd: '1.2', note: 'ปันผล, ไตรมาส 1' }),
  ];

  it('writes rows the importer reads straight back', () => {
    const csv = buildLedgerCsv({ transactions: ledger, portfolioNames: { [PORTFOLIO]: 'พอร์ตหลัก' }, timeZone: 'Asia/Bangkok' });
    const preview = previewCsvImport({ text: csv, portfolioId: PORTFOLIO, timezone: 'Asia/Bangkok' });
    expect(preview.fileError).toBeNull();
    expect(preview.rows.map((row) => [row.type, row.symbol, row.quantity, row.price, row.amount, row.error]))
      .toEqual([
        ['deposit', '', '', '', '1000', null],
        ['acquisition', 'AAPL', '5', '180.5', '', null],
        ['dividend', '', '', '', '1.2', null],
      ]);
    expect(parseCsv(csv)[1].slice(0, 2)).toEqual(['2026-03-01', '10:30']);
    expect(preview.rows[2].note).toBe('ปันผล, ไตรมาส 1');
  });

  it('defuses spreadsheet formulas in free text but leaves negative numbers alone', () => {
    expect(csvCell('=HYPERLINK("x")', { text: true })).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('-12.5')).toBe('-12.5');
    expect(csvCell('@SUM(A1)', { text: true })).toBe("'@SUM(A1)");
  });
});
