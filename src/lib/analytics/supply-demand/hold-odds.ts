/**
 * How often a daily zone like this one held, once price reached it.
 *
 * Held means: price touches the zone and closes back out the side it came from
 * within 10 bars, before any close through the far edge.
 *
 * Fitted and checked by `scripts/zone-hold-odds.ts` (2026-12-26) on zones as the
 * daily chart draws them, over every range it offers. Fitted on 159 US stocks in
 * 2016–2021. In each check set (109 other tickers from 2022, all tickers
 * 2001–2015, ETFs and volatile names; 1.3 million zones) no tenth of zones was
 * off by more than 4 points. Past holds, side, distance and range were offered
 * to the model too and added nothing worth having, so only thickness is left.
 *
 * It is a description, not an edge: a random level of the same thickness holds
 * just as often. Never present it as a chance of profit or as a strong zone.
 */

const INTERCEPT = 1.0491;
const LOG_WIDTH = 0.4999;
/** The thickness (ATR) the fit saw, 1st to 99th percentile; beyond it nothing was learnt. */
const MIN_WIDTH_ATR = 0.18;
const MAX_WIDTH_ATR = 1.5;
/** The check sets were off by up to 4 points, so a finer figure would be made up. */
const STEP_PCT = 5;

/** Bars a zone gets to push price back out; the wording on screen quotes it. */
export const HOLD_ODDS_BARS = 10;

/** Percent to the nearest 5, or `null` when thickness cannot be measured. Daily US bars only. */
export function zoneHoldOddsPct(zone: { low: number; high: number }, atr: number): number | null {
  const width = (zone.high - zone.low) / atr;
  if (!Number.isFinite(width) || width <= 0) return null;
  const clamped = Math.min(MAX_WIDTH_ATR, Math.max(MIN_WIDTH_ATR, width));
  const chance = 1 / (1 + Math.exp(-(INTERCEPT + LOG_WIDTH * Math.log(clamped))));
  return Math.round((chance * 100) / STEP_PCT) * STEP_PCT;
}
