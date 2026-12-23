import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNewsProvider } from '../provider';
import { ALPACA_MAX_PAGES, AlpacaNewsProvider } from './alpaca';
import { NewsApiProvider } from './newsapi';

afterEach(() => vi.unstubAllGlobals());

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const options = { since: new Date(NOW - 3_600_000), deadlineAt: NOW + 20_000 };

/** The response example at https://docs.alpaca.markets/us/reference/news-3, not a recording. */
const alpacaItem = (overrides: Record<string, unknown> = {}) => ({
  id: 24843171, headline: 'Apple Leader &amp; Chip Maker', author: 'Charles Gross',
  created_at: '2026-12-24T11:00:00Z', updated_at: '2026-12-24T11:05:00Z',
  summary: 'A short summary.', content: '<p>Apple said <b>revenue</b> rose 8%.</p><script>alert(1)</script><p>AT&amp;T fell.</p>',
  images: [{ size: 'large', url: 'https://cdn.example.com/l.jpg' }, { size: 'thumb', url: 'https://cdn.example.com/t.jpg' }],
  symbols: ['AAPL', 'BRK.B'], source: 'benzinga', url: 'https://www.benzinga.com/a/1', ...overrides,
});
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const page = (items: unknown[], token: string | null = null) => json({ news: items, next_page_token: token });
const alpaca = (fetcher: typeof fetch, sleep = vi.fn(async () => {})) =>
  new AlpacaNewsProvider({ keyId: 'id', secretKey: 'secret' }, fetcher, () => NOW, sleep);
const urlOf = (mock: { mock: { calls: unknown[][] } }, call: number) => new URL(String(mock.mock.calls[call]![0]));

describe('Alpaca News', () => {
  it('sends the documented query and keeps the keys in the headers', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => page([]));
    await alpaca(fetcher).fetchSymbolNews(['AAPL', 'NVDA'], options);
    const url = urlOf(fetcher, 0);
    expect(url.origin + url.pathname).toBe('https://data.alpaca.markets/v1beta1/news');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      symbols: 'AAPL,NVDA', start: '2026-12-24T11:00:00.000Z', end: '2026-12-24T12:00:00.000Z',
      limit: '50', sort: 'desc', include_content: 'true', exclude_contentless: 'true',
    });
    expect(fetcher.mock.calls[0]![1]!.headers).toMatchObject({ 'APCA-API-KEY-ID': 'id', 'APCA-API-SECRET-KEY': 'secret' });
  });

  it('turns HTML into text, and accepts a null link and an empty body', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => page([alpacaItem(), alpacaItem({ id: 2, url: null, content: '', images: [] })]));
    const { articles } = await alpaca(fetcher).fetchSymbolNews(['AAPL'], options);
    expect(articles[0]).toMatchObject({
      provider: 'alpaca', providerId: '24843171', title: 'Apple Leader & Chip Maker', symbols: ['AAPL', 'BRK.B'], excerpt: false,
    });
    expect(articles[0]!.content.replace(/\s+/g, ' ')).toBe('Apple said revenue rose 8%. AT&T fell.');
    expect(articles[1]).toMatchObject({ url: null, imageUrl: null, content: 'A short summary.', excerpt: true });
  });

  it('names the publisher, never the service, when a story has no source', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => page([alpacaItem({ source: '' }), alpacaItem({ id: 2, source: null, url: null })]));
    const { articles } = await alpaca(fetcher).fetchSymbolNews(['AAPL'], options);
    expect(articles.map((article) => article.source)).toEqual(['benzinga.com', 'ไม่ระบุสำนักข่าว']);
  });

  it('follows page tokens and stops at five pages, saying so', async () => {
    let served = 0;
    const two = vi.fn<typeof fetch>(async () => { served += 1; return page([alpacaItem({ id: served })], served < 2 ? 'next' : null); });
    expect(await alpaca(two).fetchSymbolNews(['AAPL'], options)).toMatchObject({ capped: false, articles: [{ providerId: '1' }, { providerId: '2' }] });
    expect(urlOf(two, 1).searchParams.get('page_token')).toBe('next');

    const endless = vi.fn<typeof fetch>(async () => page([alpacaItem()], 'more'));
    expect((await alpaca(endless).fetchSymbolNews(['AAPL'], options)).capped).toBe(true);
    expect(endless).toHaveBeenCalledTimes(ALPACA_MAX_PAGES);
  });

  it('asks for the index funds and for everything, and merges the two', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => page([alpacaItem()]));
    const { articles } = await alpaca(fetcher).fetchMarketNews(options);
    expect(urlOf(fetcher, 0).searchParams.get('symbols')).toBe('SPY,QQQ,DIA,IWM');
    expect(urlOf(fetcher, 1).searchParams.has('symbols')).toBe(false);
    expect(articles).toHaveLength(1);
  });

  it('backs off on 429, then gives up', async () => {
    const sleep = vi.fn(async () => {});
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json({}, 429)).mockResolvedValueOnce(page([alpacaItem()]));
    expect((await alpaca(fetcher, sleep).fetchSymbolNews(['AAPL'], options)).error).toBeNull();
    expect(sleep).toHaveBeenCalledWith(1_000);

    const refused = vi.fn<typeof fetch>(async () => json({}, 429));
    expect((await alpaca(refused).fetchSymbolNews(['AAPL'], options)).error?.code).toBe('NEWS_PROVIDER_RATE_LIMITED');
    expect(refused).toHaveBeenCalledTimes(3);
  });

  it('leaves the rest of the minute to the pages when little allowance remains', async () => {
    const reset = String(NOW / 1000 + 60);
    const fetcher = vi.fn<typeof fetch>(async () => json({ news: [alpacaItem()], next_page_token: 'more' }, 200, {
      'X-RateLimit-Limit': '200', 'X-RateLimit-Remaining': '10', 'X-RateLimit-Reset': reset,
    }));
    const result = await alpaca(fetcher).fetchSymbolNews(['AAPL'], options);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.articles).toHaveLength(1);
    expect(result.error?.code).toBe('NEWS_PROVIDER_RATE_LIMITED');
  });

  it.each([[401, 'NEWS_PROVIDER_INVALID_KEY'], [403, 'NEWS_PROVIDER_INVALID_KEY'], [400, 'NEWS_PROVIDER_BAD_REQUEST'], [500, 'NEWS_PROVIDER_UPSTREAM_FAILURE']])(
    'reports HTTP %i as %s', async (status, code) => {
      expect((await alpaca(vi.fn<typeof fetch>(async () => json({}, status))).fetchSymbolNews(['AAPL'], options)).error?.code).toBe(code);
    });
});

describe('NewsAPI', () => {
  const item = (overrides: Record<string, unknown> = {}) => ({
    source: { name: 'Example' }, title: 'AAPL rises', url: 'https://example.com/a', urlToImage: null,
    publishedAt: '2026-12-23T03:30:00Z', description: 'Apple rose.', content: 'Apple rose… [+120 chars]', ...overrides,
  });
  const body = (...articles: unknown[]) => vi.fn<typeof fetch>(async () => json({ status: 'ok', articles }));
  const later = { ...options, deadlineAt: Date.now() + 1e9 };
  const newsapi = (fetcher: typeof fetch, reserve = async () => true) => new NewsApiProvider('private-key', reserve, fetcher);

  it('keeps the key out of the URL', async () => {
    const fetcher = body(item());
    await newsapi(fetcher).fetchMarketNews(later);
    expect(String(fetcher.mock.calls[0]![0])).not.toContain('private-key');
  });

  it('maps the image verbatim, and drops an unusable one', async () => {
    const { articles } = await newsapi(body(
      item({ urlToImage: 'https://biztoc.com/cdn/thumb.webp' }), item({ url: 'https://example.com/b', urlToImage: 'not a url' }),
    )).fetchMarketNews(later);
    expect(articles.map((article) => article.imageUrl)).toEqual(['https://biztoc.com/cdn/thumb.webp', null]);
  });

  it('drops withdrawn [Removed] tombstones', async () => {
    const { articles } = await newsapi(body(item({ title: '[Removed]', url: 'https://removed.com' }), item())).fetchMarketNews(later);
    expect(articles.map((article) => article.title)).toEqual(['AAPL rises']);
  });

  it('makes no request once the daily allowance is spent', async () => {
    const fetcher = body(item());
    expect((await newsapi(fetcher, async () => false).fetchMarketNews(later)).error?.code).toBe('NEWS_PROVIDER_RATE_LIMITED');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [json({ status: 'error', code: 'apiKeyInvalid' }, 401), 'NEWS_PROVIDER_INVALID_KEY'],
    [json({ status: 'error', code: 'rateLimited' }, 429), 'NEWS_PROVIDER_RATE_LIMITED'],
  ])('maps a refusal %#', async (response, code) => {
    expect((await newsapi(vi.fn<typeof fetch>(async () => response)).fetchMarketNews(later)).error?.code).toBe(code);
  });

  it.each([
    [Object.assign(new Error('slow'), { name: 'TimeoutError' }), 'NEWS_PROVIDER_TIMEOUT'],
    [new TypeError('network failed'), 'NEWS_PROVIDER_UPSTREAM_FAILURE'],
  ])('maps a lost connection %#', async (cause, code) => {
    expect((await newsapi(vi.fn<typeof fetch>(async () => { throw cause; })).fetchMarketNews(later)).error?.code).toBe(code);
  });

  it('produces the same shape as Alpaca', async () => {
    const [left] = (await alpaca(vi.fn<typeof fetch>(async () => page([alpacaItem()]))).fetchSymbolNews(['AAPL'], options)).articles;
    const [right] = (await newsapi(body(item())).fetchSymbolNews(['AAPL'], later)).articles;
    expect(Object.keys(right!).sort()).toEqual(Object.keys(left!).sort());
    for (const key of Object.keys(left!) as (keyof typeof left)[]) {
      if (key !== 'imageUrl') expect(typeof right![key], key).toBe(typeof left![key]);
    }
    expect(right!.symbols).toEqual(['AAPL']);
  });
});

describe('choosing the provider', () => {
  const settings = { alpacaKeyId: 'a', alpacaSecretKey: 'b', newsApiKey: 'c', reserveNewsApiRequest: async () => true };
  it('uses the one that is named', () => {
    expect(createNewsProvider({ ...settings, provider: 'alpaca' }).id).toBe('alpaca');
    expect(createNewsProvider({ ...settings, provider: 'newsapi' }).id).toBe('newsapi');
  });
  it('never falls back from Alpaca to NewsAPI', async () => {
    expect(() => createNewsProvider({ ...settings, alpacaKeyId: undefined, provider: 'alpaca' })).toThrow(/Alpaca/);
    const fetcher = vi.fn<typeof fetch>(async () => json({}, 500));
    vi.stubGlobal('fetch', fetcher);
    await createNewsProvider({ ...settings, provider: 'alpaca' }).fetchMarketNews({ since: new Date(), deadlineAt: Date.now() + 5_000 });
    expect(fetcher.mock.calls.every(([url]) => String(url).startsWith('https://data.alpaca.markets/'))).toBe(true);
  });
});
