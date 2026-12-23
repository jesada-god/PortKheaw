import { describe, expect, it } from 'vitest';
import { selectLatestNews } from './feed';
import { isMarketWideNews, MARKET_WIDE_NEWS_LIMIT, marketNewsRelevanceScore } from './market-wide';

function article(id: string, title: string, content: string, publishedAt: string, symbols: string[] = []) {
  return { id, title, content, source: 'Test Wire', publishedAt, url: `https://example.test/${id}`, imageUrl: null, symbols };
}
type Story = ReturnType<typeof article>;
/** What the job keeps, as the list then shows it. */
const selectMarketWideNews = (stories: Story[]) => selectLatestNews(stories.filter(isMarketWideNews), MARKET_WIDE_NEWS_LIMIT);

describe('market-wide news policy', () => {
  it('scores headline, opening and tickers but rejects trading advice and routine company news', () => {
    const macro = article(
      'macro',
      'Wall Street rises after Federal Reserve rate decision',
      'S&P 500 and Nasdaq reacted to the FOMC statement.',
      '2026-08-01T10:00:00.000Z',
    );
    const recommendation = article(
      'pick',
      'Three stocks to buy after earnings beat',
      'Analysts raised a price target.',
      '2026-08-01T11:00:00.000Z',
    );
    expect(marketNewsRelevanceScore(macro)).toBeGreaterThanOrEqual(4);
    expect(selectMarketWideNews([recommendation, macro])).toEqual([macro]);
  });

  it('admits the broad market moving on its own, and still nothing off-topic', () => {
    const futures = article(
      'futures',
      '"More Inclined To Sell Rallies Than Buy Dips": Futures Slip As Micron Crashes',
      'Futures Slip As Micron Crashes',
      '2026-12-18T13:30:01.000Z',
    );
    const rebound = article(
      'rebound',
      "Futures Extend AI Rebound As Google's Gemini Helium Wows",
      "Futures Extend AI Rebound As Google's Gemini Helium Wows",
      '2026-12-21T13:00:21.000Z',
    );
    const politics = article(
      'politics',
      'How Harvard Law School lost the war on Christmas to a can of Diet Coke',
      'The war on Christmas came to Harvard Law School this month.',
      '2026-12-17T09:00:00.000Z',
    );
    const company = article(
      'company',
      'Oracle Stock Rises: What\'s Going On?',
      'Oracle shares are slightly higher Monday as the company joins a federal initiative.',
      '2026-12-21T15:52:55.000Z',
    );
    expect(selectMarketWideNews([futures, rebound, politics, company]).map((item) => item.id))
      .toEqual(['rebound', 'futures']);
  });

  it('deduplicates syndicated headlines, orders newest first and caps the feed at ten', () => {
    const stories = Array.from({ length: 15 }, (_, index) => article(
      `story-${index}`,
      `Stock market reacts to CPI inflation report ${index}`,
      'S&P 500 index futures moved after the macro release.',
      `2026-08-01T${String(index + 5).padStart(2, '0')}:00:00.000Z`,
    ));
    const duplicate = { ...stories[14]!, id: 'duplicate', url: 'https://other.test/story' };
    const selected = selectMarketWideNews([...stories, duplicate]);
    expect(selected).toHaveLength(10);
    expect(selected[0]?.publishedAt).toBe(stories[14]?.publishedAt);
    expect(selected.filter((item) => item.title === stories[14]?.title)).toHaveLength(1);
  });

  it('returns a truthful empty state payload when nothing passes', () => {
    expect(selectMarketWideNews([
      article('contract', 'Small company signs customer contract', 'Routine business update.', '2026-08-01T10:00:00.000Z'),
    ])).toEqual([]);
  });

  it('reads the tickers: an index fund is the market, one company with scene-setting is not', () => {
    const at = '2026-08-01T10:00:00.000Z';
    expect(isMarketWideNews(article('spy', 'Fed holds rates', 'Officials cited inflation.', at, ['SPY']))).toBe(true);
    expect(isMarketWideNews(article('one', 'Acme opens a plant', 'The S&P 500 fell on tariff news while stocks slipped.', at, ['ACME']))).toBe(false);
  });
});
