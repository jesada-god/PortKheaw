import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  createNewsDatabase, fakeProvider, fetched, providerArticle, readMigration, NEWS_MIGRATION, summaryAnswer,
} from '@/src/test/news-db';
import { NewsProviderError, type NewsFetchResult, type NewsProvider } from '../providers/contract';
import { handleNewsRequest, handleSymbolNewsRequest } from '../route';
import type { NewsStore } from '../store';
import { runNewsIngest } from './run';
import type { NewsModelCall } from './summarize';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

/*
 * The job against the real migration on a real Postgres. Only the news provider
 * and Gemini are stand-ins. PGlite has one connection, so two runs interleave
 * between statements; it cannot prove the advisory lock under true parallelism.
 */
let database: Awaited<ReturnType<typeof createNewsDatabase>>;
let store: NewsStore;
const model = vi.fn<NewsModelCall>(async () => summaryAnswer());
const log = vi.fn();

beforeAll(async () => { database = await createNewsDatabase(); store = database.store; });
afterAll(async () => { await database.db.close(); });
beforeEach(async () => {
  await database.reset();
  model.mockReset();
  model.mockImplementation(async () => summaryAnswer());
  log.mockReset();
  await database.db.exec("insert into public.watchlist_items (symbol) values ('NVDA')");
});

const run = (provider: NewsProvider, extra: { dailyLimit?: number; now?: () => number } = {}) =>
  runNewsIngest({ store, getProvider: () => provider, callModel: model, model: 'test-model', dailyLimit: 200, log, ...extra });
const ofSymbols = (...articles: ReturnType<typeof providerArticle>[]) => fakeProvider(() => fetched([]), () => fetched(articles)).provider;
const rows = async <T = Record<string, unknown>>(sql: string) => (await database.db.query<T>(sql)).rows;
const macro = (id: string, overrides = {}) => providerArticle(id, {
  title: `Wall Street falls after Federal Reserve decision ${id}`, symbols: ['SPY'], ...overrides,
});
const failed = (code: ConstructorParameters<typeof NewsProviderError>[0]): NewsFetchResult =>
  ({ articles: [], error: new NewsProviderError(code, 'no'), capped: false });

describe('what is summarised', () => {
  it('asks Gemini nothing on a second run over the same stories', async () => {
    const provider = ofSymbols(providerArticle('1'), providerArticle('2'));
    await run(provider);
    expect(model).toHaveBeenCalledTimes(2);
    model.mockClear();
    const second = await run(provider);
    expect(model).not.toHaveBeenCalled();
    expect(second).toMatchObject({ created: 0, changed: 0, summarized: 0 });
  });

  it('asks only about the two new stories out of ten', async () => {
    const first = Array.from({ length: 8 }, (_, index) => providerArticle(`old-${index}`));
    await run(ofSymbols(...first));
    expect(model).toHaveBeenCalledTimes(8);
    model.mockClear();
    await run(ofSymbols(...first, providerArticle('new-1'), providerArticle('new-2')));
    expect(model).toHaveBeenCalledTimes(2);
    expect(model.mock.calls.map(([prompt]) => /story (new-\d)/.exec(prompt)?.[1]).sort()).toEqual(['new-1', 'new-2']);
  });

  it('re-summarises a story whose text changed, once, and replaces its summary', async () => {
    const original = providerArticle('1');
    await run(ofSymbols(original, providerArticle('2')));
    model.mockClear();
    model.mockImplementation(async () => summaryAnswer({ title_th: 'สรุปฉบับใหม่' }));
    await run(ofSymbols({ ...original, content: `${original.content} Correction added.`, updatedAt: new Date().toISOString() }, providerArticle('2')));
    expect(model).toHaveBeenCalledTimes(1);
    const titles = (await store.listBySymbols(['NVDA'], 10)).map((item) => item.titleTh);
    expect(titles).toHaveLength(2);
    expect(titles.filter((title) => title === 'สรุปฉบับใหม่')).toHaveLength(1);
  });

  it('ignores a new updated_at over the same text', async () => {
    const original = providerArticle('1');
    await run(ofSymbols(original));
    model.mockClear();
    await run(ofSymbols({ ...original, updatedAt: new Date().toISOString() }));
    expect(model).not.toHaveBeenCalled();
  });

  it('does not re-summarise when only the prompt version differs', async () => {
    await run(ofSymbols(providerArticle('1')));
    await database.db.exec("update public.news_articles set prompt_version = 'older'");
    model.mockClear();
    await run(ofSymbols(providerArticle('1')));
    expect(model).not.toHaveBeenCalled();
  });

  it('never summarises a story twice when two runs overlap', async () => {
    const provider = ofSymbols(...Array.from({ length: 8 }, (_, index) => providerArticle(`s${index}`)));
    const reports = await Promise.all([run(provider), run(provider)]);
    expect(model).toHaveBeenCalledTimes(8);
    expect(new Set(model.mock.calls.map(([prompt]) => prompt)).size).toBe(8);
    expect(reports[0].summarized + reports[1].summarized).toBe(8);
  });

  it('summarises one story once when it has two tickers and both market queries return it', async () => {
    await database.db.exec("insert into public.watchlist_items (symbol) values ('AMD')");
    const story = macro('both', { symbols: ['NVDA', 'AMD', 'SPY'] });
    await run(fakeProvider(() => fetched([story, story]), () => fetched([story])).provider);
    expect(model).toHaveBeenCalledTimes(1);
    const [market, nvda, amd] = await Promise.all([store.listMarket(10), store.listBySymbols(['NVDA'], 10), store.listBySymbols(['AMD'], 10)]);
    expect([market, nvda, amd].map((list) => list.length)).toEqual([1, 1, 1]);
    expect(new Set([market[0]!.id, nvda[0]!.id, amd[0]!.id]).size).toBe(1);
  });

  it('treats the same link under another id as one story, and null links as separate ones', async () => {
    await run(ofSymbols(
      providerArticle('1', { url: 'https://www.publisher.com/story/?utm_source=a' }),
      providerArticle('2', { url: 'https://publisher.com/story' }),
      providerArticle('3', { url: null }),
      providerArticle('4', { url: null }),
    ));
    expect(model).toHaveBeenCalledTimes(3);
  });

  it('takes ten a run, newest first, and lends an unused share to the other side', async () => {
    const at = (minutes: number) => ({ publishedAt: new Date(Date.now() - minutes * 60_000).toISOString() });
    const market = Array.from({ length: 2 }, (_, index) => macro(`m${index}`, at(300 + index)));
    const stock = Array.from({ length: 12 }, (_, index) => providerArticle(`s${index}`, at(index)));
    await run(fakeProvider(() => fetched(market), () => fetched(stock)).provider);
    const done = await rows<{ provider_id: string }>("select provider_id from public.news_articles where status = 'done' order by provider_id");
    expect(done.map((row) => row.provider_id)).toEqual(['m0', 'm1', 's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7']);
  });

  it('gives each side five when both are full', async () => {
    const market = Array.from({ length: 7 }, (_, index) => macro(`m${index}`));
    const stock = Array.from({ length: 7 }, (_, index) => providerArticle(`s${index}`));
    await run(fakeProvider(() => fetched(market), () => fetched(stock)).provider);
    expect(await rows("select is_market, count(*)::int as n from public.news_articles where status = 'done' group by 1 order by 1"))
      .toEqual([{ is_market: false, n: 5 }, { is_market: true, n: 5 }]);
  });
});

describe('failures', () => {
  it('stops after three attempts, waiting between them, and shows the headline', async () => {
    model.mockRejectedValue(new Error('down'));
    const provider = ofSymbols(providerArticle('1'));
    for (const attempt of [1, 2, 3]) {
      await run(provider);
      expect(model).toHaveBeenCalledTimes(attempt);
      await run(provider);
      expect(model).toHaveBeenCalledTimes(attempt);
      await database.db.exec("update public.news_articles set next_attempt_at = now() - interval '1 second' where status = 'pending'");
    }
    expect(await rows('select status, attempts from public.news_articles')).toEqual([{ status: 'failed', attempts: 3 }]);
    const [item] = await store.listBySymbols(['NVDA'], 10);
    expect(item).toMatchObject({ title: 'NVIDIA story 1', url: 'https://publisher.com/1', summary: null });
    expect(item!.titleTh).toBeUndefined();
  });

  it('keeps showing the old summary while a new one fails', async () => {
    const original = providerArticle('1');
    await run(ofSymbols(original));
    model.mockRejectedValue(new Error('down'));
    await run(ofSymbols({ ...original, content: `${original.content} Updated.` }));
    expect((await store.listBySymbols(['NVDA'], 10))[0]!.titleTh).toBe('NVIDIA รายได้ไตรมาส 2 โต 56%');
  });

  it('keeps serving stored stories when Alpaca is down, and still works the backlog', async () => {
    await run(ofSymbols(providerArticle('1')));
    model.mockClear();
    await store.upsert([{ article: providerArticle('waiting'), isMarket: false, create: true }]);
    const report = await run(fakeProvider(() => failed('NEWS_PROVIDER_UPSTREAM_FAILURE'), () => failed('NEWS_PROVIDER_UPSTREAM_FAILURE')).provider);
    expect(report.errors.length).toBeGreaterThan(0);
    expect(model).toHaveBeenCalledTimes(1);
    const response = await handleSymbolNewsRequest('NVDA', { getStore: () => store });
    expect(response.status).toBe(200);
    expect((await response.json()).news).toHaveLength(2);
  });

  it('does not move the watermark past a failed query', async () => {
    await run(fakeProvider(() => failed('NEWS_PROVIDER_TIMEOUT')).provider);
    expect(await store.ingestState('alpaca')).not.toHaveProperty('market');
    await run(fakeProvider(() => fetched([])).provider);
    expect(await store.ingestState('alpaca')).toHaveProperty('market');
  });

  it('stops asking after a refused key', async () => {
    const { provider, calls } = fakeProvider(() => failed('NEWS_PROVIDER_INVALID_KEY'));
    await run(provider);
    expect(calls).toEqual({ market: 1, symbols: [] });
  });

  it('isolates one ticker the provider rejects', async () => {
    await database.db.exec("insert into public.watchlist_items (symbol) values ('AMD'), ('BAD')");
    const provider: NewsProvider = {
      id: 'alpaca', symbolBatchSize: 40, fetchMarketNews: async () => fetched([]),
      fetchSymbolNews: async (batch) => batch.includes('BAD') ? failed('NEWS_PROVIDER_BAD_REQUEST')
        : fetched(batch.map((symbol) => providerArticle(symbol, { symbols: [symbol] }))),
    };
    await run(provider);
    expect((await rows<{ provider_id: string }>('select provider_id from public.news_articles order by 1')).map((row) => row.provider_id)).toEqual(['AMD', 'NVDA']);
  });

  it('refuses the answer to text that changed while the model was writing', async () => {
    const original = providerArticle('1');
    model.mockImplementationOnce(async () => {
      await store.upsert([{ article: { ...original, content: `${original.content} Newer.` }, isMarket: false, create: true }]);
      return summaryAnswer({ title_th: 'ของเก่า' });
    });
    const report = await run(ofSymbols(original));
    expect(report.summarized).toBe(0);
    expect(await rows('select status, summary from public.news_articles')).toEqual([{ status: 'pending', summary: null }]);
  });

  it('takes over a claim whose run died', async () => {
    await store.upsert([{ article: providerArticle('1'), isMarket: false, create: true }]);
    const options = { market: 5, stock: 5, dailyLimit: 200, staleSeconds: 300, maxAttempts: 3 };
    expect(await store.claim(options)).toHaveLength(1);
    expect(await store.claim(options)).toHaveLength(0);
    await database.db.exec("update public.news_articles set processing_started_at = now() - interval '6 minutes'");
    expect(await store.claim(options)).toHaveLength(1);
  });

  it('gives back stories it has no time left to summarise', async () => {
    let clock = Date.now();
    const { provider } = fakeProvider(() => fetched([]), () => { clock += 40_000; return fetched([providerArticle('1')]); });
    const report = await run(provider, { now: () => clock });
    expect(report.released).toBe(1);
    expect(model).not.toHaveBeenCalled();
    expect(await rows('select status, attempts from public.news_articles')).toEqual([{ status: 'pending', attempts: 0 }]);
    expect(await rows('select used from public.news_quota_usage')).toEqual([{ used: 0 }]);
  });
});

describe('allowances', () => {
  it('stops at the daily Gemini limit and still serves the stories', async () => {
    const provider = ofSymbols(...Array.from({ length: 6 }, (_, index) => providerArticle(`s${index}`)));
    await run(provider, { dailyLimit: 2 });
    await run(provider, { dailyLimit: 2 });
    expect(model).toHaveBeenCalledTimes(2);
    expect(await store.listBySymbols(['NVDA'], 10)).toHaveLength(6);
  });

  it('adds up the plain request counts other servers send, with no ceiling', async () => {
    await Promise.all([3, 4, 5].map((amount) => store.reserveQuota('use:yahoo', 2_000_000_000, amount)));
    expect(await rows("select used from public.news_quota_usage where bucket = 'use:yahoo'")).toEqual([{ used: 12 }]);
  });

  it('hands out a counted allowance exactly, whoever asks', async () => {
    const granted = await Promise.all(Array.from({ length: 12 }, () => store.reserveQuota('newsapi', 10, 1)));
    expect(granted.filter((value) => value === 1)).toHaveLength(10);
  });
});

describe('a story with only a headline', () => {
  const headline = () => providerArticle('1', { title: 'NVIDIA shares slip', content: '' });

  it('is marked limited by our code and keeps no invented number', async () => {
    model.mockImplementation(async (prompt) => {
      expect(prompt).toContain('source_depth: limited');
      return summaryAnswer({
        title_th: 'หุ้น NVIDIA อ่อนตัว', one_liner: 'ราคาหุ้นปรับลง', what_happened: 'หุ้น NVIDIA ปรับลง',
        why_it_matters: { text: 'อาจกระทบดัชนี 3%', basis: 'analysis' }, watch_next: ['งบวันที่ 28', 'ทิศทางหุ้นชิป'], source_depth: 'full',
      });
    });
    await run(ofSymbols(headline()));
    const summary = (await store.listBySymbols(['NVDA'], 1))[0]!.summary!;
    expect(summary).toMatchObject({ source_depth: 'limited', key_numbers: [], why_it_matters: null, watch_next: ['ทิศทางหุ้นชิป'] });
    expect(JSON.stringify(summary)).not.toMatch(/\d/);
  });

  it('is refused outright when the main text invents one', async () => {
    model.mockImplementation(async () => summaryAnswer({ title_th: 'หุ้น NVIDIA ลง 4%', what_happened: 'หุ้นลง', one_liner: 'ราคาลง' }));
    expect(await run(ofSymbols(headline()))).toMatchObject({ summarized: 0, failed: 1 });
  });
});

describe('pages', () => {
  it('serve a hundred visits without one call to a news API or Gemini', async () => {
    await run(fakeProvider(() => fetched([macro('m')]), () => fetched([providerArticle('1')])).provider);
    model.mockClear();
    const network = vi.fn(async () => { throw new Error('a page reached the network'); });
    vi.stubGlobal('fetch', network);
    try {
      const { id } = (await store.listMarket(1))[0]!;
      for (let visit = 0; visit < 100; visit += 1) {
        const home = await handleNewsRequest(new NextRequest('https://app.test/api/news?portfolio=NVDA&watchlist=AMD'), { getStore: () => store });
        const stock = await handleSymbolNewsRequest('NVDA', { getStore: () => store });
        expect([home.status, stock.status, (await store.get(id))?.id]).toEqual([200, 200, id]);
      }
    } finally { vi.unstubAllGlobals(); }
    expect(network).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it('hide low-relevance stories from the market list only', async () => {
    model.mockImplementation(async () => summaryAnswer({ us_market_relevance: 'low' }));
    const story = macro('1', { symbols: ['SPY', 'NVDA'] });
    await run(fakeProvider(() => fetched([story])).provider);
    expect(await store.listMarket(10)).toHaveLength(0);
    expect(await store.listBySymbols(['NVDA'], 10)).toHaveLength(1);
  });

  it('answer with an empty list before anything is collected', async () => {
    const response = await handleNewsRequest(new NextRequest('https://app.test/api/news'), { getStore: () => store });
    expect(await response.json()).toMatchObject({ data: { articles: [] }, error: null });
  });
});

describe('the followed tickers', () => {
  it('come from watchlists and live portfolios, once each', async () => {
    await database.db.exec(`
      insert into public.watchlist_items (symbol) values ('NVDA'), ('AAPL');
      insert into public.portfolios (id, deleted_at) values
        ('00000000-0000-4000-8000-000000000001', null), ('00000000-0000-4000-8000-000000000002', now());
      insert into public.portfolio_transactions values
        ('00000000-0000-4000-8000-000000000001', 'AAPL', null),
        ('00000000-0000-4000-8000-000000000001', 'MSFT270115C00400000', 'MSFT'),
        ('00000000-0000-4000-8000-000000000001', null, null),
        ('00000000-0000-4000-8000-000000000002', 'TSLA', null);`);
    expect(await store.followedSymbols()).toEqual(['AAPL', 'MSFT', 'NVDA']);
  });
});

describe('the browser roles', () => {
  const as = async (role: string, sql: string) => {
    await database.db.exec(`set role ${role}`);
    try { return await database.db.query(sql); } finally { await database.db.exec('reset role'); }
  };

  it.each(['anon', 'authenticated'])('%s can neither read nor write a story, nor run a news function', async (role) => {
    await store.upsert([{ article: providerArticle('1'), isMarket: true, create: true }]);
    for (const sql of [
      'select original_content from public.news_articles', 'select id from public.news_articles',
      "update public.news_articles set original_title = 'x'", 'delete from public.news_articles',
      'select * from public.news_article_symbols', 'select * from public.news_quota_usage', 'select * from public.news_ingest_state',
      'select public.list_news_articles(null, 10)', 'select public.claim_news_articles(5, 5, 200, 300, 3)',
      'select public.list_news_followed_symbols()', "select public.upsert_news_articles('[]')",
    ]) await expect(as(role, sql), sql).rejects.toThrow(/permission denied/);
  });

  it('the server role can, and no reader returns the original text', async () => {
    await store.upsert([{ article: providerArticle('1'), isMarket: true, create: true }]);
    const { rows: found } = await as('service_role', 'select public.list_news_articles(null, 10) as list');
    expect(JSON.stringify(found)).toContain('NVIDIA story 1');
    expect(JSON.stringify(found)).not.toContain('data center products');
    await expect(as('service_role', 'select public.list_news_followed_symbols()')).resolves.toBeDefined();
  });
});

it('the migration can be applied twice', async () => {
  await store.upsert([{ article: providerArticle('1'), isMarket: true, create: true }]);
  await database.db.exec(readMigration(NEWS_MIGRATION));
  expect(await store.listMarket(10)).toHaveLength(1);
});

describe('while an operator has paused the model', () => {
  it('stores the stories, asks nothing and reports no error', async () => {
    const report = await runNewsIngest({
      store, getProvider: () => ofSymbols(providerArticle('1')), callModel: model, callOverview: model,
      aiPaused: true, model: 'test-model', dailyLimit: 200, log,
    });
    expect(model).not.toHaveBeenCalled();
    expect(report).toMatchObject({ aiPaused: true, created: 1, summarized: 0, errors: [] });
    expect(await rows('select status, attempts from public.news_articles')).toEqual([{ status: 'pending', attempts: 0 }]);
  });
});
