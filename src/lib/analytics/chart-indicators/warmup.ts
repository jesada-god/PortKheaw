/**
 * Bars from before the chart's first candle, for the indicators only.
 *
 * An EMA 200 has no value until its 200th bar, so calculated from the displayed
 * candles alone it starts part-way across the chart, or not at all on a short
 * range. These older bars give every line a value at the first candle. They are
 * never drawn and never reach zones, volume or statistics.
 */

import type { CandleInterval } from '@/src/lib/market-data/candles/contracts';
import type { CanonicalBar } from '../canonical-bars';

const DAY = 86_400;

/**
 * Calendar days read before the first candle. Around 600 bars where the source
 * has them: 200 to start the longest EMA, the rest for its starting value to
 * stop mattering.
 */
const LOOKBACK_DAYS: Record<CandleInterval, number> = {
  '1m': 5, '2m': 6, '3m': 6,
  '5m': 14, '10m': 26, '15m': 36, '30m': 58, '45m': 58,
  '1h': 130, '2h': 230, '3h': 300, '4h': 440,
  '1D': 870, Week: 4_200, Month: 12_200,
};

/** How old the source's bars may be, one day inside its own limit. Daily and wider have none. */
const OLDEST_DAYS: Partial<Record<CandleInterval, number>> = {
  '1m': 29, '2m': 29, '3m': 29,
  '5m': 59, '10m': 59, '15m': 59, '30m': 59, '45m': 59,
  '1h': 729, '2h': 729, '3h': 729, '4h': 729,
};

/**
 * The period to request for bars older than `firstTime` (epoch seconds), or null
 * when the source has nothing older. Both ends sit on whole days, so a rolling
 * range whose first candle moves every few minutes keeps asking for the same period.
 */
export function warmupBounds(
  interval: CandleInterval,
  firstTime: number,
  now: number,
): { period1: number; period2: number } | null {
  const day = Math.floor(firstTime / DAY) * DAY;
  const oldest = OLDEST_DAYS[interval];
  const limit = oldest === undefined ? DAY : (Math.floor(now / DAY) - oldest + 1) * DAY;
  const period1 = Math.max(day - LOOKBACK_DAYS[interval] * DAY, limit);
  return period1 < firstTime ? { period1, period2: day + DAY } : null;
}

/** The older bars followed by the displayed ones, with no overlap. */
export function withWarmup(older: readonly CanonicalBar[], bars: readonly CanonicalBar[]): readonly CanonicalBar[] {
  const first = bars[0]?.time;
  if (first === undefined || !older.length) return bars;
  return [...older.filter((bar) => bar.time < first), ...bars];
}

/** Only the points that belong to a displayed candle. */
export function fromFirstBar<T extends { time: number }>(points: readonly T[], bars: readonly CanonicalBar[]): T[] {
  const first = bars[0]?.time ?? Number.POSITIVE_INFINITY;
  return points.filter((point) => point.time >= first);
}
