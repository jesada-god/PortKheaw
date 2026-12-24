import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { normalizeKeyFigures } from '@/src/lib/market-data/providers/yahoo/profile';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';
import { loadKeyFigures } from './key-figures';
import { resolveYearRange, type StockKeyFigures } from './key-figures-view';

const raw = (value: number) => ({ raw: value });

function summary(input: {
  detail?: Record<string, unknown>;
  eps?: number;
  reportingCurrency?: string;
}) {
  return {
    quoteSummary: {
      result: [{
        summaryDetail: { currency: 'USD', ...input.detail },
        defaultKeyStatistics: input.eps === undefined ? {} : { trailingEps: raw(input.eps) },
        financialData: input.reportingCurrency ? { financialCurrency: input.reportingCurrency } : {},
      }],
      error: null,
    },
  };
}

describe('key figures', () => {
  it('reads a profitable company that pays a dividend', () => {
    expect(normalizeKeyFigures(summary({
      detail: {
        previousClose: raw(140), trailingPE: raw(15.8), averageVolume: raw(230_298_619),
        dividendYield: raw(0.0073), yield: {}, fiftyTwoWeekLow: raw(118.25), fiftyTwoWeekHigh: raw(243.37),
      },
      eps: 8.88,
      reportingCurrency: 'USD',
    }))).toEqual({
      yearLow: 118.25, yearHigh: 243.37, trailingPe: 15.8, trailingEps: 8.88,
      averageVolume: 230_298_619, dividendYieldPercent: expect.closeTo(0.73, 6),
    });
  });

  it('has no P/E and no yield for a loss-making company that pays nothing', () => {
    const figures = normalizeKeyFigures(summary({
      detail: { previousClose: raw(13.14), dividendYield: raw(0) }, eps: -2.14, reportingCurrency: 'USD',
    }));
    expect(figures.trailingPe).toBeNull();
    expect(figures.dividendYieldPercent).toBeNull();
    expect(figures.trailingEps).toBe(-2.14);
  });

  it('reads what a fund pays out, and no EPS', () => {
    const figures = normalizeKeyFigures(summary({
      detail: { previousClose: raw(728.7), trailingPE: raw(22.28), dividendYield: {}, yield: raw(0.0103) },
    }));
    expect(figures).toMatchObject({ trailingPe: 22.28, trailingEps: null });
    expect(figures.dividendYieldPercent).toBeCloseTo(1.03, 6);
  });

  it('prints EPS for a foreign company only when it is proven to be in dollars', () => {
    const listing = { previousClose: raw(347.09), trailingPE: raw(23.39) };
    expect(normalizeKeyFigures(summary({ detail: listing, eps: 14.96, reportingCurrency: 'TWD' })).trailingEps).toBe(14.96);
    // The same earnings in Taiwan dollars per local share.
    expect(normalizeKeyFigures(summary({ detail: listing, eps: 95.2, reportingCurrency: 'TWD' })).trailingEps).toBeNull();
    // A loss has no P/E to prove the unit with.
    expect(normalizeKeyFigures(summary({ detail: { previousClose: raw(10) }, eps: -4, reportingCurrency: 'CNY' })).trailingEps).toBeNull();
  });

  it('is null, not an error, when the source fails or is slow', async () => {
    const options = { cache: new SharedRequestCache(), waitMs: 20 };
    await expect(loadKeyFigures('AAA', { ...options, source: { getKeyFigures: () => Promise.reject(new Error('down')) } }))
      .resolves.toBeNull();
    await expect(loadKeyFigures('BBB', { ...options, source: { getKeyFigures: () => new Promise<StockKeyFigures>(() => {}) } }))
      .resolves.toBeNull();
  });
});

describe('the 52-week range', () => {
  it('places the price and says how far it is under the high', () => {
    expect(resolveYearRange({ yearLow: 100, yearHigh: 200 }, 150))
      .toEqual({ low: 100, high: 200, position: 50, belowHighPercent: 25 });
  });

  it('moves the end a new high or low has just passed', () => {
    expect(resolveYearRange({ yearLow: 100, yearHigh: 200 }, 210)).toMatchObject({ high: 210, position: 100, belowHighPercent: 0 });
    expect(resolveYearRange({ yearLow: 100, yearHigh: 200 }, 90)).toMatchObject({ low: 90, position: 0 });
  });

  it('is absent without both ends or without a price', () => {
    expect(resolveYearRange(null, 150)).toBeNull();
    expect(resolveYearRange({ yearLow: null, yearHigh: 200 }, 150)).toBeNull();
    expect(resolveYearRange({ yearLow: 100, yearHigh: 200 }, null)).toBeNull();
    expect(resolveYearRange({ yearLow: 100, yearHigh: 100 }, 100)).toBeNull();
  });
});
