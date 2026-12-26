'use client';

import { useEffect, useRef, useState } from 'react';
import { normalizeCanonicalBars, type CanonicalBar } from '@/src/lib/analytics/canonical-bars';
import { warmupBounds } from '@/src/lib/analytics/chart-indicators';
import { normalizedCandleResultSchema, type CandleInterval } from '@/src/lib/market-data/candles/contracts';

const NONE: readonly CanonicalBar[] = [];

/**
 * Candles older than the chart's first one, read once an indicator is on.
 * `query` is the chart's own interval, range, adjustment and session, so the
 * older bars are the same kind. Without them the lines still draw, only shorter.
 */
export function useIndicatorWarmup(input: {
  symbol: string;
  interval: CandleInterval;
  query: string;
  firstTime: number | null;
  enabled: boolean;
}): readonly CanonicalBar[] {
  const { symbol, interval, query, firstTime, enabled } = input;
  const [loaded, setLoaded] = useState<Record<string, readonly CanonicalBar[]>>({});
  const requested = useRef(new Set<string>());
  const day = firstTime == null ? null : Math.floor(firstTime / 86_400);
  const key = `${symbol}?${query}&day=${day}`;

  useEffect(() => {
    if (!enabled || firstTime == null) return;
    // Deferred so that switching an indicator on paints before the request starts.
    const timer = window.setTimeout(async () => {
      if (requested.current.has(key)) return;
      const bounds = warmupBounds(interval, firstTime, Math.floor(Date.now() / 1_000));
      if (!bounds) return;
      requested.current.add(key);
      try {
        const response = await fetch(
          `/api/market/candles?symbol=${encodeURIComponent(symbol)}&${query}&period1=${bounds.period1}&period2=${bounds.period2}`,
          { cache: 'no-store' },
        );
        const parsed = response.ok ? normalizedCandleResultSchema.safeParse((await response.json()).data) : null;
        if (!parsed?.success) throw new Error('no older candles');
        const bars = normalizeCanonicalBars(parsed.data.candles.map((candle) => ({ ...candle, time: candle.timestamp })));
        setLoaded((previous) => ({ ...previous, [key]: bars }));
      } catch {
        // Asked again the next time the chart or its indicators change.
        requested.current.delete(key);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [enabled, firstTime, interval, key, query, symbol]);

  return enabled ? loaded[key] ?? NONE : NONE;
}
