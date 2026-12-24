import { describe, expect, it } from 'vitest';
import { listSymbols, portfolioPriceHealth } from './price-health';
import type { PortfolioSummary } from './types';

const holding = (symbol: string, values: Record<string, unknown>) => ({ symbol, quantity: 1, marketPrice: 10, priceStale: false, priceAsOf: null, ...values });

describe('portfolio price health', () => {
  it('names missing and stale prices, and the oldest saved quote', () => {
    const summary = {
      holdings: [
        holding('AAPL', { priceStale: true, priceAsOf: '2026-03-02T10:00:00Z' }),
        holding('NVDA', { priceStale: true, priceAsOf: '2026-03-01T10:00:00Z' }),
        holding('TSLA', { marketPrice: null }),
        holding('MSFT', {}),
      ],
      optionPositions: [],
    } as unknown as PortfolioSummary;
    expect(portfolioPriceHealth(summary)).toEqual({ missing: ['TSLA'], stale: ['AAPL', 'NVDA'], oldestAsOf: '2026-03-01T10:00:00Z' });
  });

  it('keeps a long list short', () => {
    expect(listSymbols(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C และอีก 2 ตัว');
  });
});
