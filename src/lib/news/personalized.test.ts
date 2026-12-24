import { expect, it } from 'vitest';
import { loadPersonalizedNews } from './personalized';
import type { StoredNews } from './store';

const story = (id: string, title: string, symbols: string[] = []): StoredNews => ({
  id, title, source: 'Example', publishedAt: '2026-07-31T01:00:00.000Z', url: `https://example.com/${id}`,
  imageUrl: null, symbols, isMarket: false, summary: null,
});
const storeOf = (stories: StoredNews[], market: StoredNews[] = []) => ({
  listBySymbols: async (symbols: readonly string[]) => stories.filter((item) => item.symbols.some((symbol) => symbols.includes(symbol))),
  listMarket: async () => market,
});

it('orders portfolio, watchlist, then market and tags what the story is about', async () => {
  const output = await loadPersonalizedNews(
    { portfolioSymbols: ['AAPL'], watchlistSymbols: ['NVDA'], industryNames: ['Semiconductors'] },
    storeOf(
      [story('watchlist', 'New chip', ['NVDA']), story('portfolio', 'Earnings surprise', ['AAPL'])],
      [story('market', 'Semiconductors rally')],
    ),
  );
  expect(output.map((item) => item.id)).toEqual(['portfolio', 'watchlist', 'market']);
  expect(output[0]).toMatchObject({ symbols: ['AAPL'] });
  expect(output[2]).toMatchObject({ industries: ['Semiconductors'] });
});

it('uses the tickers that came with the story, not words in its headline', async () => {
  const [item] = await loadPersonalizedNews(
    { portfolioSymbols: ['ON', 'AAPL'], watchlistSymbols: [], industryNames: [] },
    storeOf([story('a', 'ON THE RISE: a supplier jumps', ['AAPL'])]),
  );
  expect(item!.symbols).toEqual(['AAPL']);
});

it("puts the reader's own tickers first, in the reader's spelling", async () => {
  const [item] = await loadPersonalizedNews(
    { portfolioSymbols: ['BRK-B'], watchlistSymbols: ['BTC-USD'], industryNames: [] },
    storeOf([story('a', 'Mixed', ['AAPL', 'BRK.B', 'BTCUSD'])]),
  );
  expect(item!.symbols).toEqual(['BRK-B', 'BTC-USD', 'AAPL']);
});
