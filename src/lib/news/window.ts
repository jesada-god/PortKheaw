/** News older than this is still listed on Home, under a line saying it is not new. */
export const MARKET_NEWS_MAX_AGE_HOURS = 48;

/**
 * The Home list reaches back two weeks, so a quiet weekend still fills it. Each
 * row carries its date.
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
