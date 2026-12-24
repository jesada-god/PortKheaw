import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { symbolSchema } from '@/src/lib/market-data/validation';
import { NEWS_MAX_COUNT, selectLatestNews } from './feed';
import { MARKET_WIDE_NEWS_LIMIT } from './market-wide';
import { loadPersonalizedNews, NEWS_READ_MARGIN } from './personalized';
import { getNewsStore, NewsStoreError, toListArticle, type NewsStore } from './store';
import { canonicalNewsSymbol } from './symbols';
import type { NewsArticle } from './types';

/**
 * The news a page shows.
 *
 * Every path here reads the database and nothing else. This module must never
 * import a news provider or the summariser: opening a page is free, however
 * many readers do it.
 */

const topicListSchema = z.string().max(4_000).transform((value) =>
  [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))].slice(0, 200));

export interface NewsRouteDependencies {
  getStore: () => NewsStore | null;
  now: () => Date;
}
const defaults: NewsRouteDependencies = { getStore: getNewsStore, now: () => new Date() };

/**
 * Runs a read, and answers "nothing yet" when there is nothing to read from: no
 * database configured, or one the news migration has not reached. A database
 * that fails is a different answer and is thrown.
 */
export async function readNews<T>(getStore: () => NewsStore | null, empty: T, read: (store: NewsStore) => Promise<T>): Promise<T> {
  const store = getStore();
  if (!store) return empty;
  try {
    return await read(store);
  } catch (cause) {
    if (!(cause instanceof NewsStoreError) || !cause.missingSchema) throw cause;
    console.warn(JSON.stringify({ event: 'news_store_not_migrated', code: cause.code }));
    return empty;
  }
}

const latest = async (rows: ReturnType<NewsStore['listMarket']>, limit: number) =>
  selectLatestNews((await rows).map(toListArticle), limit);

export async function handleNewsRequest(
  request: NextRequest,
  dependencies: Partial<NewsRouteDependencies> = {},
) {
  const deps = { ...defaults, ...dependencies };
  const params = request.nextUrl.searchParams;
  const list = (name: string) => topicListSchema.safeParse(params.get(name) ?? '');
  const symbol = params.get('symbol') ? symbolSchema.safeParse(params.get('symbol')) : null;
  const portfolio = list('portfolio');
  const watchlist = list('watchlist');
  const industries = list('industries');
  const headers = { 'Cache-Control': 'private, no-store' };
  const meta = { provider: null, timestamp: deps.now().toISOString(), asOf: null };

  if ((symbol && !symbol.success) || !portfolio.success || !watchlist.success || !industries.success) {
    return NextResponse.json({
      data: null,
      error: { code: 'NEWS_INVALID_REQUEST', message: 'Invalid news request', retryable: false },
      meta: { ...meta, status: 'unavailable' },
    }, { status: 400, headers });
  }

  try {
    const articles = await readNews<NewsArticle[]>(deps.getStore, [], (store) => {
      if (symbol) return latest(store.listBySymbols([canonicalNewsSymbol(symbol.data)], NEWS_MAX_COUNT * NEWS_READ_MARGIN), NEWS_MAX_COUNT);
      if (portfolio.data.length || watchlist.data.length || industries.data.length) {
        return loadPersonalizedNews({
          portfolioSymbols: portfolio.data, watchlistSymbols: watchlist.data, industryNames: industries.data,
        }, store);
      }
      return latest(store.listMarket(MARKET_WIDE_NEWS_LIMIT * NEWS_READ_MARGIN), MARKET_WIDE_NEWS_LIMIT);
    });
    return NextResponse.json({ data: { articles, nextCursor: null }, error: null, meta: { ...meta, status: 'live' } }, { headers });
  } catch (cause) {
    console.error(JSON.stringify({ event: 'news_read_failed', route: '/api/news', detail: cause instanceof NewsStoreError ? cause.message : 'unknown error' }));
    return NextResponse.json({
      data: null,
      error: { code: 'NEWS_UNAVAILABLE', message: 'News is temporarily unavailable', retryable: true },
      meta: { ...meta, status: 'unavailable' },
    }, { status: 502, headers });
  }
}

/** What a chart asks for: as far back as one read of the store goes. */
export const CHART_NEWS_LIMIT = 200;

/**
 * `GET /api/news/summary/{symbol}` — the stored stories of one ticker, for its
 * public page. `?view=chart` returns more of the same stories, for the pins.
 */
export async function handleSymbolNewsRequest(
  rawSymbol: string,
  dependencies: Partial<NewsRouteDependencies> = {},
  view: string | null = null,
) {
  const deps = { ...defaults, ...dependencies };
  const symbol = symbolSchema.safeParse(rawSymbol);
  if (!symbol.success) {
    return NextResponse.json({
      symbol: null, news: [], error: { code: 'NEWS_INVALID_REQUEST', message: 'Invalid symbol', retryable: false },
    }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const [read, limit] = view === 'chart' ? [CHART_NEWS_LIMIT, CHART_NEWS_LIMIT] : [NEWS_MAX_COUNT * NEWS_READ_MARGIN, NEWS_MAX_COUNT];
    const news = await readNews<NewsArticle[]>(deps.getStore, [], (store) =>
      latest(store.listBySymbols([canonicalNewsSymbol(symbol.data)], read), limit));
    return NextResponse.json({ symbol: symbol.data, news, error: null }, {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
    });
  } catch (cause) {
    console.error(JSON.stringify({ event: 'news_read_failed', route: '/api/news/summary', detail: cause instanceof NewsStoreError ? cause.message : 'unknown error' }));
    return NextResponse.json({
      symbol: symbol.data, news: [], error: { code: 'NEWS_UNAVAILABLE', message: 'News is temporarily unavailable', retryable: true },
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
