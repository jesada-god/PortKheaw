/**
 * How recent news must be to appear on Home, shared by the summary route (on
 * the server) and the feed (in the browser), so both apply the same cut.
 */
export const MARKET_NEWS_MAX_AGE_HOURS = 48;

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
