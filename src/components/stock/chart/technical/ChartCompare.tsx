'use client';

import { BENCHMARKS, type Benchmark } from '@/src/lib/analytics/benchmark-compare';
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

/** SPY/QQQ switches and, while one is on, both changes from the same first bar on screen. */
export function ChartCompare({ symbol, selected, readings, intraday, onToggle, onRetry }: {
  symbol: string;
  selected: readonly Benchmark[];
  readings: readonly CompareReading[];
  intraday: boolean;
  onToggle(benchmark: Benchmark): void;
  onRetry(benchmark: Benchmark): void;
}) {
  const ready = readings.find((reading) => reading.state === 'ready');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#242733] px-3 py-1 text-[11px] text-slate-400" data-testid="chart-compare">
      <span className="flex items-center gap-1.5">
        เทียบกับ
        {BENCHMARKS.filter((item) => item !== symbol.toUpperCase()).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={selected.includes(item)}
            onClick={() => onToggle(item)}
            className={`min-h-9 min-w-11 rounded-md border px-2 font-mono ${selected.includes(item) ? 'border-[var(--text-secondary)] bg-slate-800 text-white' : 'border-slate-700 text-slate-300'}`}
            data-testid={`chart-compare-${item}`}
          >
            {item}
          </button>
        ))}
      </span>
      {ready && (
        <span data-testid="chart-compare-result">
          ตั้งแต่ {startOf(ready.from!, intraday)}: <b className="font-mono text-slate-100">{symbol} {percent(ready.stockPct!)}</b>
        </span>
      )}
      {readings.map((reading) => (
        <span key={reading.symbol} className="inline-flex items-center gap-1" data-testid={`chart-compare-reading-${reading.symbol}`}>
          <span aria-hidden="true" className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: BENCHMARK_COLORS[reading.symbol] }} />
          {reading.symbol}{' '}
          {reading.state === 'ready' && <b className="font-mono text-slate-100">{percent(reading.benchmarkPct!)}</b>}
          {reading.state === 'loading' && 'กำลังโหลด…'}
          {reading.state === 'no-overlap' && 'ไม่มีข้อมูลช่วงเดียวกัน'}
          {reading.state === 'error' && <>โหลดไม่สำเร็จ <button type="button" className="underline" onClick={() => onRetry(reading.symbol)}>ลองใหม่</button></>}
        </span>
      ))}
    </div>
  );
}
