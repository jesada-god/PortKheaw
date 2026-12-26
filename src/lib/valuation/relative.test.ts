import { describe, expect, it } from 'vitest';
import { goingRates, marketValues, usualPremium, type Row } from './relative';

/** A market that pays 20 times profit, more for growth, with a little noise. */
const row = (index: number, change: Partial<Row> = {}): Row => {
  const margin = 0.05 + (index % 17) / 60;
  const growth = (index % 11) / 60;
  const sales = 100 + index * 3;
  const worth = 20 * margin * sales * Math.exp(3 * growth + ((index * 7919) % 13 - 6) / 100);
  const profit = Math.log(margin);
  return { symbol: `S${index}`, kind: index % 2 ? 'chip' : 'retail', sales, shares: 10, price: worth / 10, factors: [profit, profit, null, profit, null, growth, growth, 0, Math.log(sales), 0.3, margin, 0], ...change };
};
const rows = Array.from({ length: 260 }, (_, index) => row(index));

describe('what the market pays for such figures', () => {
  it('finds the going rate', () => {
    const paid = marketValues(rows);
    const misses = rows.map((item) => Math.abs(Math.log(item.price / paid.get(item.symbol)!))).sort((a, b) => a - b);
    expect(misses[130]).toBeLessThan(0.08);
  });
  it('gives a company\'s own price no say in its figure', () => {
    const before = marketValues(rows).get('S40')!;
    const dearer = marketValues(rows.map((item) => item.symbol === 'S40' ? { ...item, price: item.price * 1.2 } : item)).get('S40')!;
    expect(dearer / before).toBeCloseTo(1, 2);
  });
  it('says nothing from too few companies', () => {
    expect(marketValues(rows.slice(0, 100)).size).toBe(0);
  });
});

describe('the usual gap', () => {
  it('is the middle of the last twelve quarters, and needs six', () => {
    expect(usualPremium([9, 9, ...Array.from({ length: 12 }, () => 0.2)])).toBe(0.2);
    expect(usualPremium([0.1, 0.1, null, 0.1, 0.1, 0.1])).toBeNull();
    expect([...goingRates(new Map([['A', 10], ['B', 20]]), (symbol) => symbol === 'A' ? [0, 0, 0, 0, 0, 0] : [])]).toEqual([['A', { value: 10, usual: 0 }]]);
  });
});
