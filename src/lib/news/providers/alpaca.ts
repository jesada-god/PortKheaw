import 'server-only';
import { z } from 'zod';
import { canonicalNewsSymbol } from '../symbols';
import { htmlToText } from '../text';
import { safeExternalUrl } from '../url';
import {
  asNewsProviderError,
  mergeProviderArticles,
  NewsProviderError,
  type NewsFetchOptions,
  type NewsFetchResult,
  type NewsProvider,
  type ProviderArticle,
} from './contract';

const NEWS_URL = 'https://data.alpaca.markets/v1beta1/news';
const PAGE_SIZE = 50;
export const ALPACA_MAX_PAGES = 5;
/** The index funds whose tagged news is news about the market. */
export const MARKET_PROXY_SYMBOLS = ['SPY', 'QQQ', 'DIA', 'IWM'] as const;
/**
 * Requests per minute left untouched. The options chain and market breadth use
 * the same account, and a page a reader is waiting for outranks this job.
 */
const RATE_LIMIT_RESERVE = 20;
const MAX_429_RETRIES = 2;
const REQUEST_TIMEOUT_MS = 8_000;

/** Field names and nullability from https://docs.alpaca.markets/us/reference/news-3 */
const articleSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  headline: z.string(),
  source: z.string().nullish(),
  summary: z.string().nullish(),
  content: z.string().nullish(),
  url: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  images: z.array(z.object({ size: z.string(), url: z.string() })).nullish(),
  symbols: z.array(z.string()).nullish(),
});
const responseSchema = z.object({
  news: z.array(z.unknown()).nullable(),
  next_page_token: z.string().nullish(),
});

/** Readers are told who published a story, never which service delivered it. */
const publisherOf = (url: string | null) => url ? new URL(url).hostname.replace(/^www\./, '') : 'ไม่ระบุสำนักข่าว';

function toArticle(raw: unknown): ProviderArticle | null {
  const parsed = articleSchema.safeParse(raw);
  if (!parsed.success) return null;
  const item = parsed.data;
  const title = htmlToText(item.headline).replace(/\s+/g, ' ');
  const published = new Date(item.created_at);
  const updated = new Date(item.updated_at);
  if (!title || Number.isNaN(published.valueOf()) || Number.isNaN(updated.valueOf())) return null;
  const url = safeExternalUrl(item.url);
  const body = htmlToText(item.content ?? '');
  const images = item.images ?? [];
  const image = images.find((entry) => entry.size === 'small') ?? images.find((entry) => entry.size === 'large') ?? images[0];
  return {
    provider: 'alpaca',
    providerId: item.id,
    url,
    source: item.source?.trim() || publisherOf(url),
    title,
    content: body || htmlToText(item.summary ?? ''),
    imageUrl: safeExternalUrl(image?.url),
    publishedAt: published.toISOString(),
    updatedAt: updated.toISOString(),
    symbols: [...new Set((item.symbols ?? []).map(canonicalNewsSymbol).filter((symbol) => symbol && symbol.length <= 32))],
    excerpt: !body,
  };
}

export class AlpacaNewsProvider implements NewsProvider {
  readonly id = 'alpaca' as const;
  readonly symbolBatchSize = 40;
  /** When the account's allowance refills, once a response says it is nearly gone. */
  private blockedUntil = 0;
  private remaining: number | null = null;

  constructor(
    private readonly credentials: { keyId: string; secretKey: string },
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /** Waits if the wait fits before the deadline; otherwise ends the query. */
  private async waitUntil(time: number, deadlineAt: number) {
    const wait = time - this.now();
    if (this.now() + Math.max(0, wait) >= deadlineAt) {
      throw new NewsProviderError(
        wait > 0 ? 'NEWS_PROVIDER_RATE_LIMITED' : 'NEWS_PROVIDER_TIMEOUT',
        wait > 0 ? 'Alpaca rate limit reached' : 'No time left in this run',
        wait > 0 ? Math.ceil(wait / 1_000) : undefined,
      );
    }
    if (wait > 0) await this.sleep(wait);
  }

  private async request(url: URL, deadlineAt: number) {
    for (let attempt = 0; ; attempt += 1) {
      await this.waitUntil(this.blockedUntil, deadlineAt);
      const response = await this.fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'APCA-API-KEY-ID': this.credentials.keyId,
          'APCA-API-SECRET-KEY': this.credentials.secretKey,
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, deadlineAt - this.now()))),
      });
      const header = (name: string) => {
        const value = response.headers.get(name);
        return value === null || value.trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
      };
      const remaining = header('x-ratelimit-remaining');
      if (remaining !== null) this.remaining = remaining;
      const limit = header('x-ratelimit-limit');
      const resetAt = (header('x-ratelimit-reset') ?? 0) * 1_000;
      // A tiny limit must not make the reserve block the job forever.
      const reserve = Math.min(RATE_LIMIT_RESERVE, Math.floor((limit ?? 200) / 5));
      if (remaining !== null && remaining <= reserve) this.blockedUntil = Math.max(this.blockedUntil, resetAt);

      if (response.status === 429) {
        if (attempt >= MAX_429_RETRIES) throw new NewsProviderError(
          'NEWS_PROVIDER_RATE_LIMITED', 'Alpaca rate limit reached', resetAt > this.now() ? Math.ceil((resetAt - this.now()) / 1_000) : undefined,
        );
        this.blockedUntil = Math.max(resetAt, this.now() + 1_000 * 2 ** attempt);
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw new NewsProviderError('NEWS_PROVIDER_INVALID_KEY', `Alpaca News refused the credentials (HTTP ${response.status})`);
      }
      if (response.status === 400 || response.status === 422) {
        throw new NewsProviderError('NEWS_PROVIDER_BAD_REQUEST', 'Alpaca News refused the query');
      }
      if (!response.ok) throw new NewsProviderError('NEWS_PROVIDER_UPSTREAM_FAILURE', `Alpaca News returned HTTP ${response.status}`);
      const parsed = responseSchema.safeParse(await response.json());
      if (!parsed.success) throw new NewsProviderError('NEWS_PROVIDER_UPSTREAM_FAILURE', 'Alpaca News returned invalid data');
      return parsed.data;
    }
  }

  private async query(symbols: readonly string[] | null, options: NewsFetchOptions): Promise<NewsFetchResult> {
    const articles: ProviderArticle[] = [];
    const end = new Date(this.now()).toISOString();
    let pageToken: string | null = null;
    let received = 0;
    try {
      for (let page = 0; page < ALPACA_MAX_PAGES; page += 1) {
        const url = new URL(NEWS_URL);
        if (symbols) url.searchParams.set('symbols', symbols.join(','));
        url.searchParams.set('start', options.since.toISOString());
        url.searchParams.set('end', end);
        url.searchParams.set('limit', String(PAGE_SIZE));
        url.searchParams.set('sort', 'desc');
        url.searchParams.set('include_content', 'true');
        url.searchParams.set('exclude_contentless', 'true');
        if (pageToken) url.searchParams.set('page_token', pageToken);
        const body = await this.request(url, options.deadlineAt);
        received += body.news?.length ?? 0;
        for (const raw of body.news ?? []) {
          const article = toArticle(raw);
          if (article) articles.push(article);
        }
        pageToken = body.next_page_token || null;
        if (!pageToken) return { articles, error: null, capped: false, received, remaining: this.remaining };
      }
      return { articles, error: null, capped: true, received, remaining: this.remaining };
    } catch (cause) {
      return { articles, error: asNewsProviderError(cause), capped: false, received, remaining: this.remaining };
    }
  }

  /**
   * Alpaca cannot search by words, so market news is two queries: what is tagged
   * to the index funds, and simply the latest of everything. The job filters.
   */
  async fetchMarketNews(options: NewsFetchOptions): Promise<NewsFetchResult> {
    const tagged = await this.query(MARKET_PROXY_SYMBOLS, options);
    const latest = await this.query(null, options);
    return {
      articles: mergeProviderArticles(tagged.articles, latest.articles),
      error: tagged.error ?? latest.error,
      capped: tagged.capped || latest.capped,
      received: (tagged.received ?? 0) + (latest.received ?? 0),
      remaining: latest.remaining,
    };
  }

  fetchSymbolNews(symbols: readonly string[], options: NewsFetchOptions): Promise<NewsFetchResult> {
    return this.query(symbols, options);
  }
}
