import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ loadPortfolioPrices: vi.fn(), loadContinuousAcceptedMarket: vi.fn() }));
vi.mock('@/src/lib/overview/service', () => ({ loadPortfolioPrices: mocks.loadPortfolioPrices }));
vi.mock('./commodity-snapshot', () => ({ commodityAcceptedQuoteResource: vi.fn(), loadCommodityAcceptedMarket: vi.fn() }));
vi.mock('./continuous-snapshot', () => ({
  loadContinuousAcceptedMarket: mocks.loadContinuousAcceptedMarket,
  continuousAcceptedQuoteResource: (_symbol: string, value: unknown) => value,
}));

import { loadBubblePrices } from './bubble-prices';

const share = (price: number | null, change: number | null, session = 'REGULAR') => ({ display: { price, change, session } });

beforeEach(() => {
  mocks.loadPortfolioPrices.mockReset();
  mocks.loadContinuousAcceptedMarket.mockReset();
});

describe('loadBubblePrices', () => {
  it('returns the price and the close its change is measured from', async () => {
    mocks.loadPortfolioPrices.mockResolvedValue(new Map([['NVDA', share(110, 10)], ['AAPL', share(null, null, 'CLOSED')]]));
    await expect(loadBubblePrices(['NVDA', 'AAPL'])).resolves.toEqual({
      open: true,
      stream: ['NVDA'],
      quotes: [
        { symbol: 'NVDA', price: 110, prevClose: 100, trading: true, us: true },
        { symbol: 'AAPL', price: null, prevClose: null, trading: false, us: true },
      ],
    });
  });

  it('never sends crypto to the US share loader, and calls it open around the clock', async () => {
    mocks.loadContinuousAcceptedMarket.mockResolvedValue({ data: { price: 90, previousClose: 100 } });
    await expect(loadBubblePrices(['BTC-USD'])).resolves.toEqual({
      open: true, stream: [], quotes: [{ symbol: 'BTC-USD', price: 90, prevClose: 100, trading: true, us: false }],
    });
    expect(mocks.loadPortfolioPrices).not.toHaveBeenCalled();
  });

  it('streams nothing outside the regular session', async () => {
    mocks.loadPortfolioPrices.mockResolvedValue(new Map([['NVDA', share(110, 10, 'POST')]]));
    await expect(loadBubblePrices(['NVDA'])).resolves.toMatchObject({ open: true, stream: [], quotes: [{ trading: false }] });
  });

  it('says closed when no bubble can move', async () => {
    mocks.loadPortfolioPrices.mockResolvedValue(new Map([['NVDA', share(110, 10, 'CLOSED')]]));
    expect((await loadBubblePrices(['NVDA'])).open).toBe(false);
  });
});
