import 'server-only';
import { selectLatestNews } from './feed';
import { isRoutineNotice } from './market-wide';
import { toListArticle, type NewsStore, type StoredNews } from './store';

/**
 * Companies and funds large enough that their news moves the index. The news
 * feed is almost entirely about single companies, so a market list made only of
 * macro stories stays nearly empty.
 */
export const MARKET_LEADERS = [
  'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'BRK.B', 'JPM',
  'LLY', 'V', 'UNH', 'XOM', 'WMT', 'COST', 'NFLX', 'AMD', 'ORCL', 'TSM',
  'TLT', 'GLD', 'USO', 'XLK', 'XLF', 'XLE', 'SMH',
] as const;

/** So one busy company cannot be the whole market. */
const PER_LEADER = 3;
const READ = 60;

/** Market stories, and the leaders' stories the summary judged to matter to it. */
export async function loadMarketStories(
  store: Pick<NewsStore, 'listMarket' | 'listBySymbols'>, limit: number,
): Promise<StoredNews[]> {
  const [market, leaders] = await Promise.all([store.listMarket(READ), store.listBySymbols(MARKET_LEADERS, READ)]);
  const taken = new Map<string, number>();
  const chosen = leaders.filter((story) => {
    if (story.isMarket || !story.summary || story.summary.us_market_relevance === 'low') return false;
    const symbols = story.symbols.filter((symbol) => (MARKET_LEADERS as readonly string[]).includes(symbol));
    if (symbols.every((symbol) => (taken.get(symbol) ?? 0) >= PER_LEADER)) return false;
    symbols.forEach((symbol) => taken.set(symbol, (taken.get(symbol) ?? 0) + 1));
    return true;
  });
  const byId = new Map([...market, ...chosen].filter((story) => !isRoutineNotice(story.title)).map((story) => [story.id, story]));
  return selectLatestNews([...byId.values()].map(toListArticle), limit).map((article) => byId.get(article.id)!);
}
