import { lastUsSessionClose, usTradingSessionsBetween } from '@/src/lib/market-data/us-market-calendar';
import type { MarketSignalDataGap } from './types';

/**
 * The finished US session the daily candles should already contain but do not.
 *
 * This is what "not fresh" has to mean for a daily signal. How the bytes arrived —
 * from the provider or from our own six-hour cache — says nothing about whether a
 * day is missing.
 */
export function missingUsSession(latestCandleDate: string | null, now: string): MarketSignalDataGap | null {
  const expected = lastUsSessionClose(now)?.date;
  if (!expected || !latestCandleDate || latestCandleDate >= expected) return null;
  return {
    kind: 'missing-session',
    latestDate: latestCandleDate,
    expectedDate: expected,
    sessions: usTradingSessionsBetween(latestCandleDate, expected) ?? 1,
  };
}
