import type { NextRequest } from 'next/server';
import { guardAuthenticatedMarketRoute } from '@/src/lib/market-data/api-access';
import { handleNewsRequest } from '@/src/lib/news/route';

/**
 * The news feed, for the dashboard.
 *
 * `/` requires a session as of the public/authenticated split, and `NewsFeed`
 * renders nowhere else — the stock page's news tab is `NewsTab`, which calls
 * `/api/news/summary/{symbol}` and stays public with that page.
 *
 * It reads stored stories and never calls the news provider or Gemini. It stays
 * gated because the request carries the symbols a reader owns, and its answer is
 * that reader's own.
 */
export async function GET(request: NextRequest) {
  const access = await guardAuthenticatedMarketRoute(request, 'news-feed');
  if (access.refusal) return access.refusal;
  return handleNewsRequest(request);
}
