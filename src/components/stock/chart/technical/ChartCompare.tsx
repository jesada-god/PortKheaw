'use client';

import type { Benchmark } from '@/src/lib/analytics/benchmark-compare';
import { barTimeZone, thaiBarDay } from '@/src/lib/analytics/trading-day';

/** Mid-tones that read on the light and the dark chart, and match no EMA. */
export const BENCHMARK_COLORS: Record<Benchmark, string> = { SPY: '#8b95a7', QQQ: '#14b8a6' };

export interface CompareReading {
  symbol: Benchmark;
  state: 'loading' | 'error' | 'no-overlap' | 'ready';
  benchmarkPct?: number;
  stockPct?: number;
  from?: number;
}

const percent = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;

function startOf(time: number, intraday: boolean): string {
  if (!intraday) return thaiBarDay(time);
  const clock = new Date(time * 1_000).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: barTimeZone(time) });
  return `${thaiBarDay(time)} ${clock}`;
}

/** While a benchmark is on: both changes, from the same first bar on screen. */
export function ChartCompareReadings({ symbol, readings, intraday, onRetry }: {
  symbol: string;
  readings: readonly CompareReading[];
  intraday: boolean;
  onRetry(benchmark: Benchmark): void;
}) {
  const ready = readings.find((reading) => reading.state === 'ready');
  return (
    <>
      {ready && (
        <span className="whitespace-nowrap" data-testid="chart-compare-result">
          ตั้งแต่ {startOf(ready.from!, intraday)}: <span className="text-[var(--text)]">{symbol} {percent(ready.stockPct!)}</span>
        </span>
      )}
      {readings.map((reading) => (
        <span key={reading.symbol} className="inline-flex items-center gap-1 whitespace-nowrap" data-testid={`chart-compare-reading-${reading.symbol}`}>
          <span aria-hidden="true" className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: BENCHMARK_COLORS[reading.symbol] }} />
          {reading.symbol}{' '}
          {reading.state === 'ready' && <span className="text-[var(--text)]">{percent(reading.benchmarkPct!)}</span>}
          {reading.state === 'loading' && 'กำลังโหลด…'}
          {reading.state === 'no-overlap' && 'ไม่มีข้อมูลช่วงเดียวกัน'}
          {reading.state === 'error' && <>โหลดไม่สำเร็จ <button type="button" className="relative underline after:absolute after:-inset-3" onClick={() => onRetry(reading.symbol)}>ลองใหม่</button></>}
        </span>
      ))}
    </>
  );
}
