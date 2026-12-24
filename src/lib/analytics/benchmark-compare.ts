/**
 * SPY and QQQ beside a stock, both measured from the first bar on screen.
 *
 * The benchmark is redrawn on the stock's own price scale: its price times
 * (stock ÷ benchmark) at the starting bar. On screen that is exactly the two %
 * curves from one starting point, and the axis stays in dollars, so zones, EMAs
 * and the cost line remain where they belong.
 */

import type { CandleInterval } from '@/src/lib/market-data/candles/contracts';
import type { CanonicalBar } from './canonical-bars';
import { barDayKey } from './trading-day';

export const BENCHMARKS = ['SPY', 'QQQ'] as const;
export type Benchmark = (typeof BENCHMARKS)[number];

export interface BenchmarkClose { time: number; close: number }

export interface BenchmarkComparison {
  points: { time: number; value: number }[];
  /** Epoch seconds of the shared starting bar. */
  from: number;
  stockPct: number;
  benchmarkPct: number;
}

/** Bars of two symbols that cover the same slot share this key. */
function slot(time: number, interval: CandleInterval): string {
  if (interval === '1D') return barDayKey(time);
  if (interval === 'Week') return String(Math.floor((Date.parse(barDayKey(time)) / 86_400_000 + 3) / 7));
  if (interval === 'Month') return barDayKey(time).slice(0, 7);
  return String(time);
}

/** `null` when the two share no bar in view. A bar only one of them has is left out, never filled in. */
export function compareWithBenchmark(
  bars: readonly CanonicalBar[],
  benchmark: readonly BenchmarkClose[],
  interval: CandleInterval,
  visible: { from: number; to: number } | null,
): BenchmarkComparison | null {
  const closes = new Map(benchmark.map((item) => [slot(item.time, interval), item.close]));
  const shared = bars.flatMap((bar, index) => {
    const close = closes.get(slot(bar.time, interval));
    return close && close > 0 && bar.close > 0 ? [{ index, time: bar.time, stock: bar.close, benchmark: close }] : [];
  });
  const from = Math.max(0, Math.ceil(visible?.from ?? 0));
  const to = Math.min(bars.length - 1, Math.floor(visible?.to ?? bars.length - 1));
  const inView = shared.filter((item) => item.index >= from && item.index <= to);
  if (inView.length < 2) return null;
  const [start, end] = [inView[0], inView.at(-1)!];
  const scale = start.stock / start.benchmark;
  return {
    points: shared.map((item) => ({ time: item.time, value: item.benchmark * scale })),
    from: start.time,
    stockPct: (end.stock / start.stock - 1) * 100,
    benchmarkPct: (end.benchmark / start.benchmark - 1) * 100,
  };
}
