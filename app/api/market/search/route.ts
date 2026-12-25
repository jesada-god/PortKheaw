import type { NextRequest } from 'next/server';
import { getMarketDataProvider } from '@/src/lib/market-data';
import { marketDataResponse } from '@/src/lib/market-data/route';
import { searchParamsSchema } from '@/src/lib/market-data/validation';

export async function GET(request: NextRequest) {
  /*
   * `sharedCache`: the instrument list is the same for everybody and this
   * endpoint backs `/search`, which is public. Nothing in the body depends on
   * who is asking, so a shared cache is free throughput rather than a leak.
   * Public caching is opt-in as of the cache-header change — see
   * `applyFreshnessCacheHeaders` for why the default had to flip.
   */
  return marketDataResponse(async () => {
    const { q, assetType, includeDelisted, limit } = searchParamsSchema.parse({
      q: request.nextUrl.searchParams.get('q') ?? '',
      assetType: request.nextUrl.searchParams.get('assetType') ?? undefined,
      includeDelisted: request.nextUrl.searchParams.get('includeDelisted') ?? undefined,
      limit: request.nextUrl.searchParams.get('limit') ?? undefined,
    });
    const { searchInstrumentMaster } = await import('@/src/lib/instruments/search');
    const master = await searchInstrumentMaster(q, { assetType, includeDelisted, limit });
    const { resolveInstrumentSearch } = await import('@/src/lib/instruments/search-resolution');
    // Logos are only read here. One is fetched when a reader opens or follows the stock.
    return resolveInstrumentSearch(
      master,
      getMarketDataProvider,
      q,
      { assetType, includeDelisted, limit },
    );
  }, { sharedCache: true, route: '/api/market/search' });
}
