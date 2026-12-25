import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { observedMarketDataResponse } from '@/src/lib/market-data/route';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { loadBubblePrices } from '@/src/lib/stock-detail/bubble-prices';
import { liveGatewayAvailable } from '@/src/lib/stock-detail/live-gateway';

/** A watchlist; there are at most five bubbles. */
const symbolsSchema = z.array(symbolSchema).min(1).max(30);

/** Price and previous close for several stocks in one request, and which of them trade live. */
export async function GET(request: NextRequest) {
  const raw = new URL(request.url).searchParams.get('symbols') ?? '';
  const response = await observedMarketDataResponse(
    request,
    { route: '/api/market/quotes', symbol: null },
    async () => {
      const prices = await loadBubblePrices([...new Set(symbolsSchema.parse(raw.split(',')))]);
      const live = prices.stream.length > 0 && await liveGatewayAvailable();
      return {
        data: { ...prices, stream: live ? prices.stream : [] },
        freshness: { status: 'cached' as const, asOf: null, maxAgeSeconds: null },
      };
    },
  );
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
