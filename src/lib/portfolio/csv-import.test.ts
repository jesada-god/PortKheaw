import { describe, expect, it } from 'vitest';
import { CSV_IMPORT_TEMPLATE, importOrder, parseCsv, previewCsvImport } from './csv-import';

const portfolioId = '11111111-1111-4111-8111-111111111111';
const preview = (text: string) => previewCsvImport({ text, portfolioId, timezone: 'Asia/Bangkok' });

describe('CSV import', () => {
  it('parses quotes, doubled quotes, embedded commas and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('accepts the built-in template with no errors', () => {
    const result = preview(CSV_IMPORT_TEMPLATE);
    expect(result.fileError).toBeNull();
    expect(result.rows.map((row) => [row.type, row.error])).toEqual([
      ['deposit', null], ['acquisition', null], ['disposal', null], ['dividend', null],
    ]);
  });

  it('understands Thai headers, Thai types, DD/MM/YYYY, Buddhist years and money formatting', () => {
    const result = preview('วันที่,ประเภท,หุ้น,จำนวน,ราคา,ค่าธรรมเนียม\n05/01/2569,ซื้อ,nvda,"1,000",$120.50,0');
    expect(result.rows[0]).toMatchObject({
      type: 'acquisition', symbol: 'NVDA', quantity: '1000', price: '120.50', occurredAt: '2026-01-05T12:00:00', error: null,
    });
  });

  it('keeps file order within a day so a buy replays before the sell under it', () => {
    const result = preview('date,type,symbol,quantity,price\n2026-01-05,buy,AAPL,1,10\n2026-01-05,sell,AAPL,1,11\n2026-01-04,deposit,,,');
    const ordered = importOrder(result.rows);
    expect(ordered.map((row) => row.line)).toEqual([4, 2, 3]);
    expect(result.rows[0].occurredAt < result.rows[1].occurredAt).toBe(true);
  });

  it('names the problem on the row instead of sending it', () => {
    const result = preview('date,type,symbol,quantity,price,amount\n2026-13-40,buy,AAPL,1,10,\n2026-01-05,swap,AAPL,1,10,\n2026-01-05,buy,AAPL,,10,\n2026-01-05,deposit,,,,abc');
    expect(result.rows.map((row) => row.error !== null)).toEqual([true, true, true, true]);
    expect(result.rows[1].error).toContain('swap');
  });

  it('refuses files without the required columns or with too many rows', () => {
    expect(preview('symbol,price\nAAPL,1').fileError).toContain('date');
    expect(preview(`date,type,amount\n${'2026-01-01,deposit,1\n'.repeat(501)}`).fileError).toContain('500');
  });

  it('refuses rows dated in the future', () => {
    const result = preview('date,type,amount\n2999-01-01,deposit,10');
    expect(result.rows[0].error).not.toBeNull();
  });
});

describe('broker exports', () => {
  const PORTFOLIO_ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
  it('reads a Webull order history: fills only, Avg Price, US dates, New York time', () => {
    const text = [
      'Name,Symbol,Side,Status,Filled,Total Qty,Price,Avg Price,Time-in-Force,Placed Time,Filled Time',
      'Apple,AAPL,Buy,Filled,5,5,@MKT,180.50,DAY,01/15/2026 09:30:00 EST,01/15/2026 09:31:05 EST',
      'Apple,AAPL,Sell,Cancelled,0,5,200.00,,GTC,01/16/2026 10:00:00 EST,',
    ].join('\n');
    const { rows, fileError } = previewCsvImport({ text, portfolioId: PORTFOLIO_ID, timezone: 'Asia/Bangkok' });
    expect(fileError).toBeNull();
    expect(rows[0]).toMatchObject({ type: 'acquisition', symbol: 'AAPL', quantity: '5', price: '180.50', error: null });
    expect(rows[0].occurredAt.startsWith('2026-01-15T21:31')).toBe(true);
    expect(rows[1].error).toBeNull();
    expect(rows[1].skipped).toContain('Cancelled');
  });

  it('reads an Interactive Brokers trade list with signed quantity and fees', () => {
    const text = [
      'Symbol,Buy/Sell,TradeDate,Quantity,TradePrice,IBCommission',
      'MSFT,SELL,20260210,-3,410.25,-1.05',
    ].join('\n');
    const { rows } = previewCsvImport({ text, portfolioId: PORTFOLIO_ID, timezone: 'Asia/Bangkok' });
    expect(rows[0]).toMatchObject({ type: 'disposal', symbol: 'MSFT', quantity: '3', price: '410.25', fee: '1.05' });
    expect(rows[0].occurredAt.startsWith('2026-02-10')).toBe(true);
  });

  it('still reads day-first Thai dates', () => {
    const text = 'date,type,amount\n13/02/2026,deposit,100\n03/04/2026,deposit,100';
    const { rows } = previewCsvImport({ text, portfolioId: PORTFOLIO_ID, timezone: 'Asia/Bangkok' });
    expect(rows.map((row) => row.occurredAt.slice(0, 10))).toEqual(['2026-02-13', '2026-04-03']);
  });
});
