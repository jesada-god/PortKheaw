import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dividendTaxKey, isWithholdingTax, withholdingTaxNote } from './dividend-tax';

describe('dividend withholding tax', () => {
  it('derives a stable, different, valid UUID for the tax row', () => {
    const key = '3f2b8c1e-9a4d-4b7e-8c2f-1a2b3c4d5e6f';
    expect(dividendTaxKey(key)).toBe(dividendTaxKey(key));
    expect(dividendTaxKey(key)).not.toBe(key);
    expect(z.string().uuid().safeParse(dividendTaxKey(key)).success).toBe(true);
  });

  it('recognises only fees that carry the marker', () => {
    expect(isWithholdingTax({ type: 'fee', note: withholdingTaxNote('aapl') })).toBe(true);
    expect(withholdingTaxNote('aapl')).toContain('(AAPL)');
    expect(isWithholdingTax({ type: 'fee', note: 'ค่าธรรมเนียม' })).toBe(false);
    expect(isWithholdingTax({ type: 'dividend', note: withholdingTaxNote('') })).toBe(false);
  });
});
