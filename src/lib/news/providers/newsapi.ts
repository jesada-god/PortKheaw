import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { htmlToText } from '../text';
import { canonicalNewsUrl, safeExternalUrl } from '../url';
import {
  asNewsProviderError,
  NewsProviderError,
  type NewsFetchOptions,
  type NewsFetchResult,
  type NewsProvider,
  type ProviderArticle,
} from './contract';

const articleSchema = z.object({
  source: z.object({ name: z.string().nullish() }), title: z.string().nullish(), url: z.string().nullish(),
  description: z.string().nullish(), content: z.string().nullish(),
  urlToImage: z.string().nullish(), publishedAt: z.string().nullish(),
});
const responseSchema = z.object({ status: z.literal('ok'), articles: z.array(articleSchema) });
const errorSchema = z.object({ status: z.literal('error'), code: z.string().optional() });

const MARKET_QUERY = '(Federal Reserve OR FOMC OR inflation OR CPI OR PCE OR payrolls OR GDP OR Treasury OR oil OR geopolitics OR regulation) AND (stock market OR Wall Street OR S&P 500 OR Nasdaq OR Dow)';
/** The free plan publishes a day late, so "since the last run" would always be empty. */
const PUBLISHING_DELAY_MS = 25 * 3_600_000;
/** Requests NewsAPI allows this app per UTC day, under the plan's 100. */
export const NEWSAPI_DAILY_LIMIT = 90;

/** NewsAPI keeps withdrawn articles with every field replaced by `[Removed]`. */
function isRemovedArticle(title: string, url: string): boolean {
  return /^\[removed\]$/i.test(title) || new URL(url).hostname === 'removed.com';
}

/** Development stand-in for Alpaca. It never sends a whole article. */
export class NewsApiProvider implements NewsProvider {
  readonly id = 'newsapi' as const;
  readonly symbolBatchSize = 8;

  constructor(
    private readonly apiKey: string,
    private readonly reserveRequest: () => Promise<boolean>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async query(query: string, pageSize: number, tag: (title: string) => string[], options: NewsFetchOptions): Promise<NewsFetchResult> {
    try {
      if (Date.now() >= options.deadlineAt) throw new NewsProviderError('NEWS_PROVIDER_TIMEOUT', 'No time left in this run');
      if (!await this.reserveRequest()) throw new NewsProviderError('NEWS_PROVIDER_RATE_LIMITED', 'NewsAPI daily allowance is spent');
      const url = new URL('https://newsapi.org/v2/everything');
      url.searchParams.set('q', query); url.searchParams.set('searchIn', 'title,description');
      url.searchParams.set('language', 'en'); url.searchParams.set('sortBy', 'publishedAt');
      url.searchParams.set('from', new Date(options.since.getTime() - PUBLISHING_DELAY_MS).toISOString());
      url.searchParams.set('pageSize', String(pageSize));
      const response = await this.fetchImpl(url, {
        headers: { Accept: 'application/json', 'X-Api-Key': this.apiKey },
        signal: AbortSignal.timeout(8_000), cache: 'no-store',
      });
      const payload: unknown = await response.json().catch(() => null);
      const failure = errorSchema.safeParse(payload);
      const code = failure.success ? failure.data.code ?? '' : '';
      if (response.status === 429 || /rateLimited|maximumResultsReached|apiKeyExhausted/i.test(code)) throw new NewsProviderError('NEWS_PROVIDER_RATE_LIMITED', 'NewsAPI rate limit exceeded');
      if (response.status === 401 || response.status === 403 || /apiKeyInvalid|apiKeyMissing|apiKeyDisabled/i.test(code)) throw new NewsProviderError('NEWS_PROVIDER_INVALID_KEY', 'NewsAPI rejected its key');
      const parsed = responseSchema.safeParse(payload);
      if (!response.ok || !parsed.success) throw new NewsProviderError('NEWS_PROVIDER_UPSTREAM_FAILURE', 'NewsAPI returned invalid data');

      const articles: ProviderArticle[] = [];
      for (const item of parsed.data.articles) {
        const title = htmlToText(item.title ?? '').replace(/\s+/g, ' ');
        const link = safeExternalUrl(item.url);
        const published = item.publishedAt ? new Date(item.publishedAt) : null;
        if (!title || !link || !published || Number.isNaN(published.valueOf()) || isRemovedArticle(title, link)) continue;
        const description = htmlToText(item.description ?? '');
        // The counter moves between responses for the same text, so it must not reach the hash.
        const excerpt = htmlToText(item.content ?? '').replace(/\s*\[\+?\d+ chars\]\s*$/, '');
        articles.push({
          provider: 'newsapi',
          providerId: createHash('sha256').update(canonicalNewsUrl(link) ?? link).digest('hex').slice(0, 32),
          url: link,
          source: item.source.name?.trim() || new URL(link).hostname,
          title,
          content: excerpt.length > description.length ? excerpt : description,
          imageUrl: safeExternalUrl(item.urlToImage),
          publishedAt: published.toISOString(),
          updatedAt: published.toISOString(),
          symbols: tag(title),
          excerpt: true,
        });
      }
      return { articles, error: null, capped: false };
    } catch (cause) {
      return { articles: [], error: asNewsProviderError(cause), capped: false };
    }
  }

  fetchMarketNews(options: NewsFetchOptions) {
    return this.query(MARKET_QUERY, 100, () => [], options);
  }

  /** NewsAPI sends no tickers; a story gets one only when its headline names it. */
  fetchSymbolNews(symbols: readonly string[], options: NewsFetchOptions) {
    const named = (title: string) => symbols.filter((symbol) =>
      new RegExp(`(^|[^A-Z0-9])${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Z0-9]|$)`).test(title));
    return this.query(`(${symbols.map((symbol) => `"${symbol}"`).join(' OR ')}) AND (stock OR company OR market)`, 100, named, options)
      .then((result) => ({ ...result, articles: result.articles.filter((article) => article.symbols.length > 0) }));
  }
}
