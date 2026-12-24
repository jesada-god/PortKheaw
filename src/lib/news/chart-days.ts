/**
 * Pins stored stories to the bars of a price chart.
 *
 * A pin says "this was published for that trading day". It never says the story
 * moved the price, and nothing here compares the two beyond choosing which pins
 * to draw larger.
 */

import type { CandleInterval } from '@/src/lib/market-data/candles/contracts';
import type { CanonicalBar } from '@/src/lib/analytics/canonical-bars';
import { barDayKey } from '@/src/lib/analytics/trading-day';
import { isTradingDate } from '@/src/lib/market-data/market-session';
import { usSessionCloseMinute } from '@/src/lib/market-data/us-market-calendar';
import type { NewsArticle } from './types';

const DAY_MS = 86_400_000;
const ATR_PERIOD = 14;

const newYorkClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const nextDate = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/**
 * The first session that could trade on a story: the same day up to the close,
 * the next trading day after it. Evenings, weekends, holidays and the 13:00
 * half-day close all follow New York's clock, whatever the reader's is.
 */
export function newsTradingDay(publishedAt: string): string | null {
  const instant = new Date(publishedAt);
  if (Number.isNaN(instant.valueOf())) return null;
  const parts = Object.fromEntries(newYorkClock.formatToParts(instant).map((part) => [part.type, part.value]));
  let date = `${parts.year}-${parts.month}-${parts.day}`;
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  if (isTradingDate(date) && minute < usSessionCloseMinute(date)) return date;
  for (let step = 0; step < 20; step += 1) {
    date = nextDate(date);
    if (isTradingDate(date)) return date;
  }
  return null;
}

const RESULTS = /\b(?:q[1-4]|(?:first|second|third|fourth)[- ]quarter|quarterly|full[- ]year|fiscal)\b.*\b(?:results?|earnings|eps|revenues?|sales|profits?)\b|\b(?:earnings|eps|revenues?)\b.*\b(?:beats?|miss(?:es)?|tops?|results?)\b|\breports?\b.*\b(?:results|earnings|eps)\b/i;
const NOT_YET = /\b(?:previews?|ahead of|upcoming|to report|set to|will report|expected to|expects|what to|before|schedules?|to announce|date)\b/i;

/**
 * Whether the publisher's headline is about results already out. The only
 * evidence available for a past earnings day, so it is described to the reader
 * as news about results, not as the earnings date.
 */
export function mentionsResults(article: Pick<NewsArticle, 'title' | 'symbols'>): boolean {
  // A round-up naming many companies is not this company's report.
  return article.symbols.length <= 2 && RESULTS.test(article.title) && !NOT_YET.test(article.title);
}

export interface NewsPin {
  /** Epoch seconds of the bar the pin sits on. */
  time: number;
  /** Newest first. */
  articles: NewsArticle[];
  /** Drawn larger: the bar moved at least one ATR(14), or there is news of results. */
  prominent: boolean;
  hasResults: boolean;
  /**
   * How many of `articles`, from the newest, came out after this bar's own day or
   * period. Only the newest bar can have any.
   */
  laterCount: number;
}

/** Whether the bar's move from the previous close was at least the ATR(14) known the day before. */
function movedHard(bars: readonly CanonicalBar[], index: number): boolean {
  if (index <= ATR_PERIOD) return false;
  let sum = 0;
  for (let cursor = index - ATR_PERIOD; cursor < index; cursor += 1) {
    const [bar, previous] = [bars[cursor], bars[cursor - 1]];
    sum += Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close));
  }
  return sum > 0 && Math.abs(bars[index].close - bars[index - 1].close) >= sum / ATR_PERIOD;
}

/**
 * One pin per bar that has news.
 *
 * A story older than the range gets no pin. One newer than the newest bar sits
 * on that bar and is counted in `laterCount`, so the reader is told it came out
 * afterwards. Weekly and monthly bars stop at the last finished period and there
 * is no bar yet after a close or over a holiday, so dropping those stories hid
 * exactly the news of the last few days.
 */
export function pinNews(
  articles: readonly NewsArticle[],
  bars: readonly CanonicalBar[],
  interval: CandleInterval,
): NewsPin[] {
  const span = interval === 'Week' ? 7 : interval === 'Month' ? 31 : 0;
  const daily = interval === '1D' || span > 0;
  const days = bars.map((bar) => barDayKey(bar.time, !daily));
  const firstBarOf = new Map<string, number>();
  days.forEach((day, index) => { if (!firstBarOf.has(day)) firstBarOf.set(day, index); });

  const indexFor = (day: string): number | null => {
    if (!span) return firstBarOf.get(day) ?? null;
    let found = -1;
    while (found + 1 < days.length && days[found + 1] <= day) found += 1;
    if (found < 0) return null;
    return (Date.parse(day) - Date.parse(days[found])) / DAY_MS < span ? found : null;
  };

  const byBar = new Map<number, NewsArticle[]>();
  const later = new Set<NewsArticle>();
  const newestDay = days.at(-1);
  for (const article of articles) {
    const day = newsTradingDay(article.publishedAt);
    if (!day || newestDay == null) continue;
    let index = indexFor(day);
    if (index == null && day > newestDay) {
      index = days.length - 1;
      later.add(article);
    }
    if (index != null) byBar.set(index, [...(byBar.get(index) ?? []), article]);
  }
  return [...byBar.entries()].sort(([left], [right]) => left - right).map(([index, list]) => {
    // The bar did not move on a story that came out after it.
    const hasResults = list.some((article) => !later.has(article) && mentionsResults(article));
    return {
      time: bars[index].time,
      articles: list.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt)),
      hasResults,
      laterCount: list.filter((article) => later.has(article)).length,
      prominent: hasResults || (daily && movedHard(bars, index)),
    };
  });
}

/** The pin a finger meant: on the tapped bar, or the nearest within `reach` bars. */
export function pinNear(pins: readonly NewsPin[], bars: readonly CanonicalBar[], time: number, reach: number): NewsPin | null {
  const tapped = bars.findIndex((bar) => bar.time === time);
  if (tapped < 0) return null;
  let best: { pin: NewsPin; distance: number } | null = null;
  for (const pin of pins) {
    const distance = Math.abs(bars.findIndex((bar) => bar.time === pin.time) - tapped);
    if (distance <= reach && (!best || distance < best.distance)) best = { pin, distance };
  }
  return best?.pin ?? null;
}
