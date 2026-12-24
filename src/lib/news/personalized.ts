import 'server-only';
import { NEWS_MAX_COUNT, selectLatestNews, selectPrioritizedNews } from './feed';
import { loadMarketStories } from './market-list';
import { toListArticle, type NewsStore } from './store';
import { canonicalNewsSymbol } from './symbols';
import type { NewsArticle } from './types';

export interface PersonalizedNewsContext {
  portfolioSymbols: readonly string[];
  watchlistSymbols: readonly string[];
  industryNames: readonly string[];
}

/** Read past the limit, because the same headline from two outlets becomes one row. */
export const NEWS_READ_MARGIN = 3;
const MAX_TAGS = 12;

const unique = (values: readonly string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];

/**
 * The reader's feed, from stored stories only: up to ten for each of the three
 * tabs, so a busy portfolio cannot push the market tab empty.
 *
 * Which holding a story is about comes from the tickers the news feed attached
 * to it. The headline is never searched for one. The reader's own tickers come
 * first and in the reader's spelling (`BRK-B`, `BTC-USD`), because that is what
 * the tabs compare against.
 */
export async function loadPersonalizedNews(
  context: PersonalizedNewsContext,
  store: Pick<NewsStore, 'listBySymbols' | 'listMarket'>,
): Promise<NewsArticle[]> {
  const portfolio = unique(context.portfolioSymbols);
  const watchlist = unique(context.watchlistSymbols);
  const industries = unique(context.industryNames);
  const limit = NEWS_MAX_COUNT * NEWS_READ_MARGIN;
  const lists = await Promise.all([
    store.listBySymbols(portfolio.map(canonicalNewsSymbol), limit),
    store.listBySymbols(watchlist.map(canonicalNewsSymbol), limit),
    loadMarketStories(store, NEWS_MAX_COUNT),
  ]);
  const mine = [...new Set([...portfolio, ...watchlist])];
  const tabs = lists.map((list) => selectLatestNews(list.map(toListArticle), NEWS_MAX_COUNT));
  return selectPrioritizedNews(tabs, NEWS_MAX_COUNT * tabs.length).map((article) => {
    const own = mine.filter((symbol) => article.symbols.includes(canonicalNewsSymbol(symbol)));
    const ownCanonical = new Set(own.map(canonicalNewsSymbol));
    const title = article.title.toLowerCase();
    return {
      ...article,
      symbols: [...own, ...article.symbols.filter((symbol) => !ownCanonical.has(symbol))].slice(0, Math.max(MAX_TAGS, own.length)),
      industries: industries.filter((industry) => title.includes(industry.toLowerCase())),
    };
  });
}
