import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleNewsRequest, handleSymbolNewsRequest } from '@/src/lib/news/route';
import { NewsStoreError, type NewsStore, type StoredNews } from '@/src/lib/news/store';

const now = () => new Date('2026-07-20T04:00:00.000Z');
const story: StoredNews = {
  id: 'a', title: 'Markets advance', source: 'Example', publishedAt: '2026-07-20T03:30:00.000Z',
  url: null, imageUrl: null, symbols: ['SPY'], isMarket: true, summary: null,
};
const storeOf = (overrides: Partial<NewsStore>) => (() => overrides as NewsStore);
const request = (query = '') => new NextRequest(`https://nexora.example/api/news${query}`);

afterEach(() => vi.restoreAllMocks());

describe('GET /api/news', () => {
  it('returns the same envelope shape on success', async () => {
    const response = await handleNewsRequest(request(), { getStore: storeOf({ listMarket: async () => [story], listBySymbols: async () => [], overview: async () => null }), now });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        articles: [{
          id: 'a', title: 'Markets advance', source: 'Example', publishedAt: '2026-07-20T03:30:00.000Z',
          url: null, imageUrl: null, symbols: ['SPY'],
        }],
        nextCursor: null,
        overview: null,
      },
      error: null,
      meta: { provider: null, timestamp: '2026-07-20T04:00:00.000Z', asOf: null, status: 'live' },
    });
  });

  it('asks for one ticker in the spelling the stories use', async () => {
    const listBySymbols = vi.fn(async () => []);
    await handleNewsRequest(request('?symbol=BTC-USD'), { getStore: storeOf({ listBySymbols }), now });
    expect(listBySymbols).toHaveBeenCalledWith(['BTCUSD'], expect.any(Number));
  });

  it('gives a chart more of the same stories, and the page its usual ten', async () => {
    const listBySymbols = vi.fn(async () => Array.from({ length: 40 }, (_item, index) => ({ ...story, id: `s${index}`, title: `Story number ${index}` })));
    const read = async (view: string | null) => (await (await handleSymbolNewsRequest('NVDA', { getStore: storeOf({ listBySymbols }), now }, view)).json()).news.length;
    expect(await read('chart')).toBe(40);
    expect(listBySymbols).toHaveBeenLastCalledWith(['NVDA'], 200);
    expect(await read(null)).toBe(10);
  });

  it('is empty, not broken, with no database or before the migration', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unmigrated = storeOf({ listMarket: async () => { throw new NewsStoreError('list_news_articles', 'PGRST202'); }, listBySymbols: async () => [] });
    for (const getStore of [() => null, unmigrated]) {
      const response = await handleNewsRequest(request(), { getStore, now });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: { articles: [] }, error: null });
    }
  });

  it('reports a failing database as retryable, without its details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = storeOf({
      listMarket: async () => { throw new Error('password=hunter2'); },
      listBySymbols: async () => { throw new Error('password=hunter2'); },
    });
    for (const response of [await handleNewsRequest(request(), { getStore: failing, now }), await handleSymbolNewsRequest('NVDA', { getStore: failing, now })]) {
      const text = await response.text();
      expect(response.status).toBe(502);
      expect(JSON.parse(text).error).toMatchObject({ code: 'NEWS_UNAVAILABLE', retryable: true });
      expect(text).not.toContain('hunter2');
    }
  });

  it('refuses a malformed symbol before reading anything', async () => {
    const getStore = vi.fn(() => null);
    expect((await handleNewsRequest(request('?symbol=%3Cscript%3E'), { getStore, now })).status).toBe(400);
    expect((await handleSymbolNewsRequest('<script>', { getStore, now })).status).toBe(400);
    expect(getStore).not.toHaveBeenCalled();
  });
});
