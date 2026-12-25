import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_MIGRATION, createNewsDatabase, fakeProvider, fetched, providerArticle, readMigration, summaryAnswer } from '@/src/test/news-db';
import { runNewsIngest } from './ingest/run';
import type { NewsModelCall } from './ingest/summarize';
import { BRIEF_READER_DAILY_LIMIT, writeSymbolBrief } from './ingest/write-brief';
import { handleSymbolNewsRequest } from './route';
import { NewsStoreError, type NewsStore } from './store';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 });

let database: Awaited<ReturnType<typeof createNewsDatabase>>;
let store: NewsStore;
const answer = (changes: Record<string, unknown> = {}) => ({
  text: JSON.stringify({ headline: 'รายได้ยังโต', summary: 'NVIDIA รายได้โต 56%', overall_impact: 'positive', sources: [1, 2], ...changes }),
  inputTokens: 700, outputTokens: 90,
});
const model = vi.fn<NewsModelCall>();

beforeAll(async () => { database = await createNewsDatabase(); store = database.store; });
afterAll(async () => { await database.db.close(); });
beforeEach(async () => {
  await database.reset();
  model.mockReset(); model.mockImplementation(async () => answer());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

/** Stores and summarises stories s0..s(count-1), as the news job does. */
const stories = (count: number, overrides: Parameters<typeof providerArticle>[1] = {}) => runNewsIngest({
  store, callModel: async () => summaryAnswer(), alwaysFollow: ['NVDA'], model: 'm', dailyLimit: 200, log: vi.fn(),
  getProvider: () => fakeProvider(() => fetched([]), () => fetched(Array.from({ length: count }, (_, index) =>
    providerArticle(`s${index}`, overrides)))).provider,
});
const ask = (user = 'reader-1', symbol = 'NVDA', dailyLimit = 60) => writeSymbolBrief(symbol, user, { store, callModel: model, model: 'm', dailyLimit });
const page = async (deps = {}) => (await handleSymbolNewsRequest('NVDA', { getStore: () => store, ...deps })).json();
const age = (minutes: number) => database.db.exec(`update public.news_symbol_briefs set
  generated_at = generated_at - interval '${minutes} minutes', claimed_at = claimed_at - interval '${minutes} minutes'`);

describe('the summary of one stock', () => {
  it('is written for the first reader and only read by the rest', async () => {
    await stories(3);
    expect(await page()).toMatchObject({ brief: null, briefDue: true });
    expect(await ask()).toMatchObject({ state: 'done', brief: { headline: 'รายได้ยังโต', story_count: 2 } });
    for (let reader = 2; reader < 12; reader += 1) {
      expect(await page()).toMatchObject({ brief: { headline: 'รายได้ยังโต' }, briefDue: false });
      expect((await ask(`reader-${reader}`)).state).toBe('done');
    }
    expect(model).toHaveBeenCalledTimes(1);
  });

  it('is written once when many open the page together', async () => {
    await stories(3);
    let release = () => {};
    model.mockImplementation(() => new Promise((resolve) => { release = () => resolve(answer()); }));
    const first = ask('reader-0');
    await vi.waitFor(() => expect(model).toHaveBeenCalled());
    const others = await Promise.all(Array.from({ length: 8 }, (_, index) => ask(`reader-${index + 1}`)));
    expect(others.map((other) => other.state)).toEqual(Array(8).fill('writing'));
    release();
    expect((await first).state).toBe('done');
    expect(await ask('late')).toMatchObject({ state: 'done', brief: { headline: 'รายได้ยังโต' } });
    expect(model).toHaveBeenCalledTimes(1);
  });

  it('is rewritten for a new story or new text, half an hour apart, and shows the old one until then', async () => {
    await stories(3);
    await ask();
    await stories(4);
    expect((await page()).briefDue).toBe(false);
    expect(await ask()).toMatchObject({ state: 'idle', brief: { headline: 'รายได้ยังโต' } });
    await age(31);
    expect(await page()).toMatchObject({ brief: { headline: 'รายได้ยังโต' }, briefDue: true });
    model.mockResolvedValueOnce(answer({ headline: 'มีเรื่องใหม่' }));
    expect((await ask()).brief!.headline).toBe('มีเรื่องใหม่');
    expect(model).toHaveBeenCalledTimes(2);
  });

  it('costs nothing when stories only grow old', async () => {
    await stories(3);
    await ask();
    await age(60);
    await database.db.exec(`update public.news_articles set published_at = now() - interval '8 days' where provider_id = 's0'`);
    expect((await page()).briefDue).toBe(false);
    expect((await ask()).state).toBe('done');
    expect(model).toHaveBeenCalledTimes(1);
    expect((await page({ now: () => new Date(Date.now() + 8 * 86_400_000) })).brief).toBeNull();
  });

  it('needs two summarised stories', async () => {
    await stories(1);
    await store.upsert([{ article: providerArticle('waiting'), isMarket: false, create: true }]);
    expect(await page()).toMatchObject({ brief: null, briefDue: false });
    expect((await ask()).state).toBe('idle');
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps the old one when Gemini fails, and waits longer after each failure', async () => {
    await stories(3);
    await ask();
    await stories(4);
    await age(31);
    model.mockRejectedValue(new Error('down'));
    expect(await ask()).toMatchObject({ state: 'idle', brief: { headline: 'รายได้ยังโต' } });
    await ask();
    expect(model).toHaveBeenCalledTimes(2);
    await age(11);
    await ask();
    await age(11);
    await ask();
    expect(model).toHaveBeenCalledTimes(3);
    await age(10);
    await ask();
    expect(model).toHaveBeenCalledTimes(4);
  });

  it('takes over from a request that died, whose late answer is refused', async () => {
    await stories(3);
    let late: (value: ReturnType<typeof answer>) => void = () => {};
    model.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    const dead = ask('reader-0');
    await vi.waitFor(() => expect(model).toHaveBeenCalled());
    await age(11);
    expect((await ask('reader-1')).state).toBe('done');
    late(answer({ headline: 'คำตอบที่มาช้า' }));
    expect((await dead).brief!.headline).toBe('รายได้ยังโต');
  });

  it.each([
    ['an invented number', { summary: 'หุ้นลง 3.7%' }], ['no source', { sources: [99] }],
    ['advice', { summary: 'นักลงทุนควรซื้อเพิ่ม' }], ['a missing headline', { headline: '' }],
  ])('is refused with %s', async (_name, changes) => {
    await stories(3);
    model.mockResolvedValueOnce(answer(changes));
    expect(await ask()).toEqual({ state: 'idle', brief: null });
  });

  it('may report an analyst’s advice as news', async () => {
    await stories(3);
    model.mockResolvedValueOnce(answer({ summary: 'นักวิเคราะห์ยังแนะนำซื้อ' }));
    expect((await ask()).state).toBe('done');
  });

  it('stops at the day’s allowance and at one account’s, apart from the news job’s own', async () => {
    await stories(3);
    expect((await ask('reader-1', 'NVDA', 0)).state).toBe('idle');
    const claim = (symbol: string, reader: string) => store.claimBrief(symbol, ['k'], {
      reader, minSeconds: 1800, staleSeconds: 45, retrySeconds: 600, readerLimit: BRIEF_READER_DAILY_LIMIT, dailyLimit: 17,
    });
    for (let index = 0; index < 15; index += 1) expect((await claim(`S${index}`, 'greedy')).state).toBe('claimed');
    expect((await claim('S15', 'greedy')).state).toBe('limit');
    expect((await claim('S15', 'b')).state).toBe('claimed');
    expect((await claim('S16', 'c')).state).toBe('claimed');
    expect((await claim('S17', 'd')).state).toBe('limit');
    const { rows } = await database.db.query('select bucket, used from public.news_quota_usage order by bucket');
    expect(rows).toEqual([{ bucket: 'gemini', used: 3 }, { bucket: 'gemini-brief', used: 17 }]);
  });

  it('never takes the list with it, and a chart does not ask for it', async () => {
    await stories(3);
    for (const code of ['PGRST202', '57014']) {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const broken = { ...store, brief: async () => { throw new NewsStoreError('get_news_symbol_brief', code); } };
      const body = await page({ getStore: () => broken });
      expect(body).toMatchObject({ brief: null, briefDue: false, error: null });
      expect(body.news).toHaveLength(3);
    }
    expect(await (await handleSymbolNewsRequest('NVDA', { getStore: () => store }, 'chart')).json()).not.toHaveProperty('brief');
  });

  it('cannot be reached by a browser role, stores no account id, runs twice, and can be undone', async () => {
    await stories(3);
    await ask('5f0c2f6e-account');
    await database.db.exec(readMigration(BRIEF_MIGRATION));
    expect((await store.brief('NVDA')).brief).not.toBeNull();
    expect(JSON.stringify((await database.db.query('select * from public.news_symbol_briefs')).rows)).not.toContain('5f0c2f6e');
    for (const role of ['anon', 'authenticated']) {
      for (const sql of ['select * from public.news_symbol_briefs', `select public.get_news_symbol_brief('NVDA')`]) {
        await database.db.exec(`set role ${role}`);
        try { await expect(database.db.query(sql)).rejects.toThrow(/permission denied/); } finally { await database.db.exec('reset role'); }
      }
    }
    await database.db.exec(readMigration('../../docs/operations/news-symbol-briefs-rollback.sql'));
    await expect(store.brief('NVDA')).rejects.toMatchObject({ missingSchema: true });
    await database.db.exec(readMigration(BRIEF_MIGRATION));
  });
});
