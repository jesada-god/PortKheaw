/**
 * How recent news must be to appear on Home, shared by the summary route (on
 * the server) and the feed (in the browser), so both apply the same cut.
 */
export const MARKET_NEWS_MAX_AGE_HOURS = 48;

/**
 * The Home list under the summary reaches back two weeks: the news source runs
 * about a day behind and a week holds only six to eight market stories, so 48 hours
 * alone leaves two or three and a week stops short of ten. Each row
 * carries its date, and the summary itself still uses only the last 48 hours.
 */
export const HOME_NEWS_LIST_MAX_AGE_HOURS = 14 * 24;
/** Home shows five stories, and five more behind "ดูเพิ่มเติม". */
export const HOME_NEWS_PREVIEW_COUNT = 5;
export const HOME_NEWS_MAX_COUNT = 10;

export function withinNewsWindow<T extends { publishedAt: string }>(
  articles: readonly T[],
  now: Date,
  maxAgeHours: number = MARKET_NEWS_MAX_AGE_HOURS,
): T[] {
  const floor = now.getTime() - maxAgeHours * 3_600_000;
  return articles.filter((article) => {
    const at = Date.parse(article.publishedAt);
    return Number.isFinite(at) && at >= floor;
  });
}

/**
 * Whether a story is about one of the reader's holdings: a ticker named as a
 * whole word in its headline or summary line. Tickers are matched in capitals
 * only, so "ON" the company does not match "on" the word.
 */
export function mentionsAnySymbol(text: string, symbols: readonly string[]): boolean {
  return symbols.some((symbol) => {
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`).test(text);
  });
}
