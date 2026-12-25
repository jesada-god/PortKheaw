import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { NewsModelAnswer } from '@/src/lib/news/ingest/summarize';
import type { NewsFetchResult, NewsProvider, ProviderArticle } from '@/src/lib/news/providers/contract';
import { createNewsStore, NewsStoreError, type NewsRpc } from '@/src/lib/news/store';

export const NEWS_MIGRATION = '202612240003_news_articles.sql';
export const OVERVIEW_MIGRATION = '202612240005_news_market_overview.sql';
export const BRIEF_MIGRATION = '202612260002_news_symbol_briefs.sql';
export const readMigration = (name: string) => readFileSync(resolve(process.cwd(), 'supabase/migrations', name), 'utf8');

/** Only the columns `list_news_followed_symbols` reads. */
const APP_TABLES = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  -- Supabase grants new tables and functions to the browser roles by default;
  -- the migration has to take that back.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create table public.watchlist_items (user_id uuid, symbol text not null);
  create table public.portfolios (id uuid primary key, deleted_at timestamptz, archived_at timestamptz);
  create table public.portfolio_transactions (portfolio_id uuid references public.portfolios(id), symbol text, underlying_symbol text);
`;

/** The real news migration on a real Postgres, reached the way the app reaches it. */
export async function createNewsDatabase() {
  const db = new PGlite();
  await db.exec(APP_TABLES);
  await db.exec(readMigration(NEWS_MIGRATION));
  await db.exec(readMigration(OVERVIEW_MIGRATION));
  await db.exec(readMigration(BRIEF_MIGRATION));
  const rpc: NewsRpc = async (name, args) => {
    const keys = Object.keys(args);
    try {
      const { rows } = await db.query<{ value: unknown }>(
        `select public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(', ')}) as value`,
        keys.map((key) => args[key]),
      );
      return rows[0]!.value;
    } catch (cause) {
      throw new NewsStoreError(name, (cause as { code?: string }).code ?? String(cause));
    }
  };
  return {
    db,
    store: createNewsStore(rpc),
    reset: () => db.exec(`truncate public.news_symbol_briefs, public.news_market_overview, public.news_articles, public.news_article_symbols, public.news_ingest_state,
      public.news_quota_usage, public.watchlist_items, public.portfolio_transactions, public.portfolios cascade`),
  };
}

export const LONG_BODY = `NVIDIA said on Tuesday that revenue rose 56% YoY to $46.7 billion in the second quarter. ${'The company described demand for its data center products and its supply plans in detail. '.repeat(5)}`;

export function providerArticle(id: string, overrides: Partial<ProviderArticle> = {}): ProviderArticle {
  const at = new Date(Date.now() - 3_600_000).toISOString();
  return {
    provider: 'alpaca', providerId: id, url: `https://publisher.com/${id}`, source: 'benzinga',
    title: `NVIDIA story ${id}`, content: `${LONG_BODY}Item ${id}.`, imageUrl: null,
    publishedAt: at, updatedAt: at, symbols: ['NVDA'], excerpt: false, ...overrides,
  };
}

export const fetched = (articles: ProviderArticle[]): NewsFetchResult => ({ articles, error: null, capped: false });

export function fakeProvider(market: () => NewsFetchResult, symbols: () => NewsFetchResult = () => fetched([])) {
  const calls = { market: 0, symbols: [] as string[][] };
  const provider: NewsProvider = {
    id: 'alpaca', symbolBatchSize: 40,
    fetchMarketNews: async () => { calls.market += 1; return market(); },
    fetchSymbolNews: async (batch) => { calls.symbols.push([...batch]); return symbols(); },
  };
  return { provider, calls };
}

export function summaryAnswer(overrides: Record<string, unknown> = {}): NewsModelAnswer {
  return {
    text: JSON.stringify({
      title_th: 'NVIDIA รายได้ไตรมาส 2 โต 56%', one_liner: 'ความต้องการชิปศูนย์ข้อมูลยังหนุนรายได้',
      what_happened: 'NVIDIA รายงานรายได้ 46.7 พันล้านดอลลาร์ เพิ่มขึ้น 56% YoY',
      key_numbers: [{ label: 'รายได้', value: '46.7 พันล้านดอลลาร์', context: '+56% YoY' }],
      why_it_matters: { text: 'อาจสะท้อนการลงทุนด้าน AI ที่ยังเดินหน้า', basis: 'analysis' },
      affected: [{ name: 'NVIDIA', ticker: 'NVDA', direction: 'positive', reason: 'รายได้เพิ่มขึ้น', basis: 'source' }],
      watch_next: ['แผนกำลังการผลิต'], overall_impact: 'positive', us_market_relevance: 'high', source_depth: 'full',
      ...overrides,
    }),
    inputTokens: 900, outputTokens: 300,
  };
}
