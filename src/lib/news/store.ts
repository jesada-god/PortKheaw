import 'server-only';
import { z } from 'zod';
import { createAdminClient } from '@/src/lib/supabase/admin';
import type { ProviderArticle } from './providers/contract';
import { newsContentHash, sourceDepthOf } from './text';
import { newsBriefSchema, newsOverviewSchema, newsSummarySchema, type NewsBrief, type NewsOverview, type NewsArticle, type NewsArticleDetail, type NewsSummary } from './types';
import { newsUrlKey, safeExternalUrl } from './url';

/** Calls one SQL function and returns its JSON. Tests bind it to a local Postgres. */
export type NewsRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export class NewsStoreError extends Error {
  constructor(readonly operation: string, readonly code: string) {
    super(`News store ${operation} failed: ${code}`);
    this.name = 'NewsStoreError';
  }
  /** The migration has not been applied to this database yet. */
  get missingSchema() { return this.code === 'PGRST202' || this.code === '42883' || this.code === '42P01'; }
}

const timestamp = z.string().transform((value, context) => {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) { context.addIssue({ code: 'custom', message: 'bad timestamp' }); return z.NEVER; }
  return date.toISOString();
});
const viewSchema = z.object({
  id: z.string(), title: z.string(), source: z.string(), url: z.string().nullable(), image_url: z.string().nullable(),
  published_at: timestamp, status: z.string(), is_market: z.boolean(), summary: z.unknown(), symbols: z.array(z.string()),
});
const claimSchema = z.object({
  id: z.string(), claim_token: z.string(), title: z.string(), content: z.string(), source: z.string(),
  published_at: timestamp, source_depth: z.enum(['full', 'limited']), attempts: z.number(), symbols: z.array(z.string()),
});
export type ClaimedNews = z.infer<typeof claimSchema>;

const briefRowSchema = z.object({ brief: newsBriefSchema, story_keys: z.array(z.string()) });
/** One stock's summary and the stories it was written from; no summary when it has none. */
export interface SymbolBriefRecord { brief: NewsBrief | null; storyKeys: string[] }
const briefClaimSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('claimed'), token: z.string() }),
  z.object({ state: z.enum(['current', 'writing', 'wait', 'limit']) }),
]);

export interface StoredNews extends NewsArticleDetail { isMarket: boolean }

function toStoredNews(raw: unknown): StoredNews | null {
  const row = viewSchema.safeParse(raw);
  if (!row.success) return null;
  // Re-validated on the way out: a summary of another shape is shown as none.
  const summary = newsSummarySchema.safeParse(row.data.summary);
  const data = row.data;
  return {
    id: data.id, title: data.title, source: data.source, publishedAt: data.published_at,
    url: safeExternalUrl(data.url), imageUrl: safeExternalUrl(data.image_url), symbols: data.symbols,
    isMarket: data.is_market,
    ...(summary.success ? {
      titleTh: summary.data.title_th, oneLiner: summary.data.one_liner, impact: summary.data.overall_impact,
    } : {}),
    summary: summary.success ? summary.data : null,
  };
}

/** A list row carries only what a list draws. */
export function toListArticle(article: StoredNews): NewsArticle {
  const { summary: _summary, isMarket: _isMarket, ...row } = article;
  return row;
}

export interface NewsUpsertItem {
  article: ProviderArticle;
  isMarket: boolean;
  /** False: refresh this story if it is stored, otherwise ignore it. */
  create: boolean;
}

export function createNewsStore(rpc: NewsRpc) {
  const list = async (symbols: readonly string[] | null, limit: number) => {
    const rows = z.array(z.unknown()).parse(await rpc('list_news_articles', { p_symbols: symbols, p_limit: limit }));
    return rows.flatMap((row) => { const article = toStoredNews(row); return article ? [article] : []; });
  };
  return {
    listMarket: (limit: number) => list(null, limit),
    listBySymbols: (symbols: readonly string[], limit: number) => symbols.length ? list(symbols, limit) : Promise.resolve([]),
    get: async (id: string) => toStoredNews(await rpc('get_news_article', { p_id: id })),

    overview: async (): Promise<NewsOverview | null> => {
      const parsed = newsOverviewSchema.safeParse(await rpc('get_news_market_overview', {}));
      return parsed.success ? parsed.data : null;
    },
    claimOverview: async (fingerprint: string, options: { minSeconds: number; retrySeconds: number; dailyLimit: number }) =>
      z.string().nullable().parse(await rpc('claim_news_market_overview', {
        p_fingerprint: fingerprint, p_min_seconds: options.minSeconds, p_retry_seconds: options.retrySeconds, p_daily_limit: options.dailyLimit,
      })),
    completeOverview: async (token: string, fingerprint: string, overview: Omit<NewsOverview, 'generated_at'>) =>
      z.boolean().parse(await rpc('complete_news_market_overview', { p_token: token, p_fingerprint: fingerprint, p_overview: overview })),

    brief: async (symbol: string): Promise<SymbolBriefRecord> => {
      const row = briefRowSchema.safeParse(await rpc('get_news_symbol_brief', { p_symbol: symbol }));
      return row.success ? { brief: row.data.brief, storyKeys: row.data.story_keys } : { brief: null, storyKeys: [] };
    },
    claimBrief: async (symbol: string, storyKeys: readonly string[], options: {
      reader: string; minSeconds: number; staleSeconds: number; retrySeconds: number; readerLimit: number; dailyLimit: number;
    }) => briefClaimSchema.parse(await rpc('claim_news_symbol_brief', {
      p_symbol: symbol, p_story_keys: storyKeys, p_reader: options.reader, p_min_seconds: options.minSeconds,
      p_stale_seconds: options.staleSeconds, p_retry_seconds: options.retrySeconds,
      p_reader_limit: options.readerLimit, p_daily_limit: options.dailyLimit,
    })),
    completeBrief: async (symbol: string, token: string, result: {
      storyKeys: readonly string[]; brief: Omit<NewsBrief, 'generated_at'>; model: string; promptVersion: string;
      inputTokens: number | null; outputTokens: number | null;
    }) => z.boolean().parse(await rpc('complete_news_symbol_brief', {
      p_symbol: symbol, p_token: token, p_story_keys: result.storyKeys, p_brief: result.brief, p_model: result.model,
      p_prompt_version: result.promptVersion, p_input_tokens: result.inputTokens, p_output_tokens: result.outputTokens,
    })),
    failBrief: async (symbol: string, token: string) =>
      z.boolean().parse(await rpc('fail_news_symbol_brief', { p_symbol: symbol, p_token: token })),

    followedSymbols: async () => z.array(z.string()).parse(await rpc('list_news_followed_symbols', {})),
    ingestState: async (provider: string) =>
      z.record(z.string(), timestamp).parse(await rpc('get_news_ingest_state', { p_provider: provider })),
    setIngestState: async (provider: string, scopes: readonly string[], at: Date) => {
      if (scopes.length) await rpc('set_news_ingest_state', { p_provider: provider, p_scopes: scopes, p_at: at.toISOString() });
    },
    reserveQuota: async (bucket: string, limit: number, amount: number) =>
      z.number().parse(await rpc('reserve_news_quota', { p_bucket: bucket, p_limit: limit, p_amount: amount })),

    upsert: async (items: readonly NewsUpsertItem[]) => {
      if (!items.length) return { created: 0, changed: 0 };
      return z.object({ created: z.number(), changed: z.number() }).parse(await rpc('upsert_news_articles', {
        p_items: items.map(({ article, isMarket, create }) => ({
          provider: article.provider, provider_id: article.providerId,
          url: article.url, url_key: newsUrlKey(article.url), source: article.source,
          title: article.title, content: article.content, image_url: article.imageUrl,
          published_at: article.publishedAt, updated_at: article.updatedAt,
          content_hash: newsContentHash(article.title, article.content),
          source_depth: article.excerpt ? 'limited' : sourceDepthOf(article.title, article.content),
          is_market: isMarket, symbols: article.symbols, create,
        })),
      }));
    },
    claim: async (options: { market: number; stock: number; dailyLimit: number; staleSeconds: number; maxAttempts: number }) =>
      z.array(claimSchema).parse(await rpc('claim_news_articles', {
        p_market: options.market, p_stock: options.stock, p_daily_limit: options.dailyLimit,
        p_stale_seconds: options.staleSeconds, p_max_attempts: options.maxAttempts,
      })),
    complete: async (claim: ClaimedNews, result: {
      summary: NewsSummary; model: string; promptVersion: string; inputTokens: number | null; outputTokens: number | null;
    }) => z.boolean().parse(await rpc('complete_news_article', {
      p_id: claim.id, p_token: claim.claim_token, p_summary: result.summary, p_model: result.model,
      p_prompt_version: result.promptVersion, p_input_tokens: result.inputTokens, p_output_tokens: result.outputTokens,
    })),
    fail: async (claim: ClaimedNews, reason: string, maxAttempts: number) => z.boolean().parse(await rpc('fail_news_article', {
      p_id: claim.id, p_token: claim.claim_token, p_error: reason, p_max_attempts: maxAttempts,
    })),
    release: async (claim: ClaimedNews) => z.boolean().parse(await rpc('release_news_article', {
      p_id: claim.id, p_token: claim.claim_token,
    })),
  };
}
export type NewsStore = ReturnType<typeof createNewsStore>;

/** The store on the service role, or `null` when this deployment has no database. */
export function getNewsStore(): NewsStore | null {
  const client = createAdminClient();
  if (!client) return null;
  // The functions' argument types are asserted by the tests that run the real SQL.
  const call = client.rpc.bind(client) as unknown as (
    name: string, args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
  return createNewsStore(async (name, args) => {
    const { data, error } = await call(name, args);
    if (error) throw new NewsStoreError(name, error.code || 'unknown');
    return data;
  });
}
