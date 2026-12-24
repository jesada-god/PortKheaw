'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Benchmark, BenchmarkClose } from '@/src/lib/analytics/benchmark-compare';
import { normalizedCandleResultSchema } from '@/src/lib/market-data/candles/contracts';

type Entry = 'loading' | 'error' | readonly BenchmarkClose[];

/**
 * Candles of the benchmarks the reader switched on. `query` is the chart's own
 * interval, range, adjustment and session, so both series are the same kind.
 */
export function useBenchmarks(selected: readonly Benchmark[], query: string) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const requested = useRef(new Set<string>());

  const load = useCallback(async (symbol: Benchmark, key: string) => {
    if (requested.current.has(key)) return;
    requested.current.add(key);
    setEntries((previous) => ({ ...previous, [key]: 'loading' }));
    let entry: Entry = 'error';
    try {
      const response = await fetch(`/api/market/candles?symbol=${symbol}&${query}`, { cache: 'no-store' });
      const parsed = response.ok ? normalizedCandleResultSchema.safeParse((await response.json()).data) : null;
      if (parsed?.success) entry = parsed.data.candles.map((candle) => ({ time: candle.timestamp, close: candle.close }));
    } catch { /* stays an error */ }
    if (entry === 'error') requested.current.delete(key);
    setEntries((previous) => ({ ...previous, [key]: entry }));
  }, [query]);

  useEffect(() => {
    // Deferred so that switching a benchmark on paints before the request starts.
    const timer = window.setTimeout(() => {
      selected.forEach((symbol) => { void load(symbol, `${symbol}?${query}`); });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, query, selected]);

  const entryOf = useCallback((symbol: Benchmark): Entry => entries[`${symbol}?${query}`] ?? 'loading', [entries, query]);
  const retry = useCallback((symbol: Benchmark) => { void load(symbol, `${symbol}?${query}`); }, [load, query]);
  return { entryOf, retry };
}
