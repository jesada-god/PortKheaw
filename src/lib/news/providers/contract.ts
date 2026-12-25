export type NewsProviderId = 'alpaca' | 'newsapi';

/** One story in the shape every provider must produce. `content` is plain text. */
export interface ProviderArticle {
  provider: NewsProviderId;
  providerId: string;
  url: string | null;
  source: string;
  title: string;
  content: string;
  imageUrl: string | null;
  publishedAt: string;
  updatedAt: string;
  symbols: string[];
  /** The provider only ever sends an excerpt, whatever its length. */
  excerpt: boolean;
}

export interface NewsFetchOptions {
  /** Only stories updated at or after this. */
  since: Date;
  /** Wall-clock time after which no further request may start. */
  deadlineAt: number;
}

/**
 * What a query brought back. `articles` is usable even when `error` is set: the
 * pages read before a failure are kept, and the caller does not move its
 * watermark, so the rest is asked for again.
 */
export interface NewsFetchResult {
  articles: ProviderArticle[];
  error: NewsProviderError | null;
  /** The page limit was reached with more stories left. */
  capped: boolean;
  /** Stories the provider sent, readable or not. Tells an empty answer from an unreadable one. */
  received?: number;
  /** Requests left in the provider's window, when it says. */
  remaining?: number | null;
}

export interface NewsProvider {
  readonly id: NewsProviderId;
  /** Tickers per `fetchSymbolNews` call. */
  readonly symbolBatchSize: number;
  fetchMarketNews(options: NewsFetchOptions): Promise<NewsFetchResult>;
  fetchSymbolNews(symbols: readonly string[], options: NewsFetchOptions): Promise<NewsFetchResult>;
}

export type NewsErrorCode =
  | 'NEWS_PROVIDER_NOT_CONFIGURED'
  | 'NEWS_PROVIDER_INVALID_KEY'
  | 'NEWS_PROVIDER_BAD_REQUEST'
  | 'NEWS_PROVIDER_RATE_LIMITED'
  | 'NEWS_PROVIDER_TIMEOUT'
  | 'NEWS_PROVIDER_UPSTREAM_FAILURE';

export class NewsProviderError extends Error {
  constructor(readonly code: NewsErrorCode, message: string, readonly retryAfterSeconds?: number) {
    super(message);
    this.name = 'NewsProviderError';
  }
}

export function asNewsProviderError(cause: unknown): NewsProviderError {
  if (cause instanceof NewsProviderError) return cause;
  if (cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')) {
    return new NewsProviderError('NEWS_PROVIDER_TIMEOUT', 'News provider timed out');
  }
  return new NewsProviderError('NEWS_PROVIDER_UPSTREAM_FAILURE', 'Could not reach news provider');
}

/** One row per story when several queries return it; tickers are merged. */
export function mergeProviderArticles(...lists: ReadonlyArray<readonly ProviderArticle[]>): ProviderArticle[] {
  const merged = new Map<string, ProviderArticle>();
  for (const article of lists.flat()) {
    const seen = merged.get(article.providerId);
    if (!seen) { merged.set(article.providerId, article); continue; }
    const latest = article.updatedAt > seen.updatedAt ? article : seen;
    merged.set(article.providerId, { ...latest, symbols: [...new Set([...seen.symbols, ...article.symbols])] });
  }
  return [...merged.values()];
}
