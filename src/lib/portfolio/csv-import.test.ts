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
