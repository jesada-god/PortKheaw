import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createNewsDatabase, fakeProvider, fetched, OVERVIEW_MIGRATION, providerArticle, readMigration, summaryAnswer } from '@/src/test/news-db';
import { loadMarketStories } from '../market-list';
import { handleNewsRequest } from '../route';
import { NewsStoreError, type NewsStore } from '../store';
import { runNewsIngest } from './run';
import type { NewsModelCall } from './summarize';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

let database: Awaited<ReturnType<typeof createNewsDatabase>>;
let store: NewsStore;
const answer = (changes: Record<string, unknown> = {}) => ({
  text: JSON.stringify({
    headline: 'ข่าวชิปเป็นเรื่องหลัก', overview: 'NVIDIA รายได้โต 56%', overall_impact: 'positive',
    effects: [{ area: 'หุ้นชิป', direction: 'positive', text: 'อาจได้แรงหนุน', basis: 'analysis', sources: [1, 2] }],
    watch_next: ['แผนกำลังการผลิต'], ...changes,
  }),
  inputTokens: 1, outputTokens: 1,
});
const overviewCall = vi.fn<NewsModelCall>(async () => answer());
const model = vi.fn<NewsModelCall>(async () => summaryAnswer());

beforeAll(async () => { database = await createNewsDatabase(); store = database.store; });
afterAll(async () => { await database.db.close(); });
beforeEach(async () => {
  await database.reset();
  overviewCall.mockReset(); overviewCall.mockImplementation(async () => answer());
  model.mockReset(); model.mockImplementation(async () => summaryAnswer());
});

const run = (count: number, extra = {}) => runNewsIngest({
  store, callModel: model, callOverview: overviewCall, alwaysFollow: ['NVDA'], model: 'm', dailyLimit: 200, log: vi.fn(),
  getProvider: () => fakeProvider(() => fetched([]), () => fetched(Array.from({ length: count }, (_, index) =>
    providerArticle(`s${index}`, { symbols: [['NVDA', 'AAPL', 'MSFT', 'TSLA'][index % 4]!] })))).provider,
  ...extra,
});
const age = (minutes: number) => database.db.exec(`update public.news_market_overview set
  generated_at = generated_at - interval '${minutes} minutes', claimed_at = claimed_at - interval '${minutes} minutes'`);
const page = async () => (await handleNewsRequest(new NextRequest('https://app.test/api/news'), { getStore: () => store })).json();

describe('the market overview', () => {
  it('is written once, stored, and served to every page without another call', async () => {
    expect((await run(4)).overview).toBe(true);
    for (let visit = 0; visit < 20; visit += 1) {
      expect((await page()).data.overview).toMatchObject({ headline: 'ข่าวชิปเป็นเรื่องหลัก', story_count: 4 });
    }
    expect(overviewCall).toHaveBeenCalledTimes(1);
    const [first] = (await page()).data.overview.effects[0].sources;
    expect((await store.get(first.id))?.titleTh).toBe(first.title);
  });

  it('is not rewritten for the same stories, nor within the hour for new ones', async () => {
    await run(4);
    await age(120);
    await run(4);
    expect(overviewCall).toHaveBeenCalledTimes(1);
    await run(5);
    expect(overviewCall).toHaveBeenCalledTimes(2);
    await run(6);
    expect(overviewCall).toHaveBeenCalledTimes(2);
  });

  it('is written once when two runs overlap', async () => {
    await run(4, { callOverview: null });
    await Promise.all([run(4), run(4)]);
    expect(overviewCall).toHaveBeenCalledTimes(1);
  });

  it('needs three stories, and an allowance', async () => {
    await run(2);
    await run(4, { dailyLimit: 4 });
    expect(overviewCall).not.toHaveBeenCalled();
  });

  it('keeps the old one, and waits, when Gemini fails', async () => {
    await run(4);
    await age(120);
    overviewCall.mockRejectedValue(new Error('down'));
    await run(5);
    await run(5);
    expect(overviewCall).toHaveBeenCalledTimes(2);
    expect((await page()).data.overview.headline).toBe('ข่าวชิปเป็นเรื่องหลัก');
  });

  it('is refused with an invented number, and loses an effect that cites no story', async () => {
    overviewCall.mockResolvedValueOnce(answer({ overview: 'ดัชนีลง 3.7%' }));
    expect((await run(4)).overview).toBe(false);
    await age(60);
    const effect = { area: 'น้ำมัน', direction: 'negative', text: 'อาจลง', basis: 'analysis' };
    overviewCall.mockResolvedValueOnce(answer({ effects: [
      { ...effect, sources: [99] }, { ...effect, text: 'อาจลง 9.9%', sources: [1] }, { ...effect, area: 'ชิป', sources: [1] },
    ] }));
    expect((await run(4)).overview).toBe(true);
    expect((await store.overview())!.effects.map((item) => item.area)).toEqual(['ชิป']);
  });

  it('disappears after two days, and never takes the list with it', async () => {
    await run(4);
    await age(49 * 60);
    expect((await page()).data).toMatchObject({ overview: null });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unmigrated = { ...store, overview: async () => { throw new NewsStoreError('get_news_market_overview', 'PGRST202'); } };
    const body = await (await handleNewsRequest(new NextRequest('https://app.test/api/news'), { getStore: () => unmigrated })).json();
    expect(body.data.overview).toBeNull();
    expect(body.data.articles).toHaveLength(4);
  });

  it('cannot be read or written by a browser role, and its migration runs twice', async () => {
    await run(4);
    await database.db.exec(readMigration(OVERVIEW_MIGRATION));
    expect(await store.overview()).not.toBeNull();
    for (const sql of ['select * from public.news_market_overview', 'select public.get_news_market_overview()']) {
      await database.db.exec('set role anon');
      try { await expect(database.db.query(sql)).rejects.toThrow(/permission denied/); } finally { await database.db.exec('reset role'); }
    }
  });
});

describe('the market list', () => {
  const save = async (id: string, relevance: string, symbols: string[], title = `Story ${id}`, isMarket = false) => {
    await store.upsert([{ article: providerArticle(id, { symbols, title }), isMarket, create: true }]);
    model.mockResolvedValueOnce(summaryAnswer({ us_market_relevance: relevance }));
    await runNewsIngest({ store, callModel: model, model: 'm', dailyLimit: 200, log: vi.fn(), getProvider: () => fakeProvider(() => fetched([])).provider });
  };
  it('adds what matters about the largest companies, three each, and no listing notices', async () => {
    for (const id of ['n1', 'n2', 'n3', 'n4']) await save(id, 'high', ['NVDA']);
    await save('low', 'low', ['AAPL']);
    await save('small', 'high', ['RKLB']);
    await save('macro', 'high', [], 'Fed holds rates', true);
    await save('notice', 'medium', ['UXIN'], 'Uxin Announces Receipt of Minimum Bid Price Notice from Nasdaq', true);
    const titles = (await loadMarketStories(store, 10)).map((story) => story.title);
    expect(titles.filter((title) => title.startsWith('Story n'))).toHaveLength(3);
    expect(titles).toContain('Fed holds rates');
    expect(titles).toHaveLength(4);
  });
});
