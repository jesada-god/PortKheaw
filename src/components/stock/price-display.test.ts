import { describe, expect, it } from 'vitest';
import { createPriceDisplay, priceDecimals } from './price-display';

describe('how the stock page writes money', () => {
  it('uses two decimals, and more for an instrument priced under one', () => {
    expect([187.42, 1, 0.45, 0.00002, null].map(priceDecimals)).toEqual([2, 2, 4, 8, 2]);
  });

  it('converts dollars to baht at the given rate', () => {
    const baht = createPriceDisplay('USD', 'THB', 32.5);
    expect(baht.format(100)).toBe('3,250.00 THB');
    expect(baht.format(-2.14)).toBe('-69.55 THB');
    expect(baht.format(null)).toBeNull();
  });

  it('stays in the source currency, and says so, when it cannot convert', () => {
    expect(createPriceDisplay('USD', 'THB', null).format(100)).toBe('100.00 USD');
    expect(createPriceDisplay('USD', 'THB', 0).format(100)).toBe('100.00 USD');
    expect(createPriceDisplay('EUR', 'THB', 32.5).format(100)).toBe('100.00 EUR');
    expect(createPriceDisplay(null, 'USD', 32.5).format(100)).toBe('100.00');
  });
});
