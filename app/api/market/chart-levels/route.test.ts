import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const access = vi.hoisted(() => ({ guardAuthenticatedMarketRoute: vi.fn() }));
const candles = vi.hoisted(() => ({ getCandles: vi.fn() }));

vi.mock('@/src/lib/market-data/api-access', () => access);
vi.mock('@/src/lib/market-data/candles', () => ({ getCandleMarketDataService: () => candles }));

import { GET } from './route';

const request = () => new NextRequest('http://localhost/api/market/chart-levels?symbol=AAPL&timeframe=1D');

describe('chart-levels route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    candles.getCandles.mockResolvedValue({
      data: {
        symbol: 'AAPL',
        provider: 'test',
        candles: [{ timestamp: 1_766_000_000, open: 200, high: 210, low: 195, close: 205, volume: 1, partial: false }],
      },
    });
  });

  it('refuses a signed-out caller before any provider is touched', async () => {
    access.guardAuthenticatedMarketRoute.mockResolvedValue({
      refusal: NextResponse.json({ data: null }, { status: 401 }),
      userId: null,
    });
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(candles.getCandles).not.toHaveBeenCalled();
  });

  it('serves classic pivots from the last completed bar to a signed-in caller', async () => {
    access.guardAuthenticatedMarketRoute.mockResolvedValue({ refusal: null, userId: 'user-1' });
    const response = await GET(request());
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(access.guardAuthenticatedMarketRoute).toHaveBeenCalledWith(expect.anything(), 'chart-levels');
    expect(payload.data).toMatchObject({ symbol: 'AAPL', basisInterval: '1D', sourceTime: 1_766_000_000 });
    expect(payload.data.pivot).toBeCloseTo((210 + 195 + 205) / 3, 6);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
});
