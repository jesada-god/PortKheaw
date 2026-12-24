import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { observedMarketDataResponse } from '@/src/lib/market-data/route';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { loadBubblePrices } from '@/src/lib/stock-detail/bubble-prices';

/** As many as there are bubbles. */
const symbolsSchema = z.array(symbolSchema).min(1).max(5);

/** Price and previous close for the recently viewed stocks, in one request. */
export async function GET(request: NextRequest) {
  const raw = new URL(request.url).searchParams.get('symbols') ?? '';
  const response = await observedMarketDataResponse(
    request,
    { route: '/api/market/quotes', symbol: null },
    async () => ({
      data: await loadBubblePrices([...new Set(symbolsSchema.parse(raw.split(',')))]),
      freshness: { status: 'cached' as const, asOf: null, maxAgeSeconds: null },
    }),
  );
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
