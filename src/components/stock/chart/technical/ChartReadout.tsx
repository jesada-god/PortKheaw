'use client';

import { readBar, volumeAverageLabel } from '@/src/lib/analytics/bar-readout';
import type { CanonicalBar } from '@/src/lib/analytics/canonical-bars';
import { barTimeZone, thaiBarDay } from '@/src/lib/analytics/trading-day';
import type { CandleInterval } from '@/src/lib/market-data/candles/contracts';
import { formatPrice } from '@/src/utils/format';

/** One study shown beside the prices: an EMA, RSI or MACD line. */
export interface ReadoutStudy {
  id: string;
  label: string;
  color: string;
  precision: number;
  points: readonly { time: number; value: number }[];
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function when(time: number, interval: CandleInterval): string {
  if (interval === '1D') return thaiBarDay(time);
  if (interval === 'Week') return `สัปดาห์ ${thaiBarDay(time)}`;
  const clock = new Date(time * 1_000).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: barTimeZone(time) });
  return `${thaiBarDay(time)} ${clock}`;
}

/**
 * The values of the bar being pointed at, or of the newest one. It sits above
 * the plot, in flow, so no number ever covers a candle. Every row is always
 * present: a strip that grew mid-hover would move the chart under the finger.
 */
export function ChartReadout({ bars, time, interval, precision, scale = 1, studies, transformed }: {
  bars: readonly CanonicalBar[];
  /** Epoch seconds of the bar pointed at; `null` shows the newest. */
  time: number | null;
  interval: CandleInterval;
  precision: number;
  /** Shown price ÷ bar price; the studies arrive already converted. */
  scale?: number;
  studies: readonly ReadoutStudy[];
  /** True while the candles are drawn as Heikin-Ashi: these stay the real prices. */
  transformed: boolean;
}) {
  const readout = readBar(bars, time);
  if (!readout) return null;
  const { bar, changePct, volumeRatio } = readout;
  const price = (value: number) => formatPrice(value * scale, { precision });
  const change = changePct == null ? '—' : `${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}%`;
  const tone = changePct == null || changePct === 0 ? 'text-slate-300' : changePct > 0 ? 'text-emerald-300' : 'text-rose-300';
  const newest = bar.time === bars.at(-1)?.time;
  return (
    <div className="space-y-1 border-b border-[#242733] px-3 py-2 text-[11px] text-slate-400" data-testid="chart-readout">
      <div className="grid gap-y-1 sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-4">
        <div className="flex items-baseline justify-between gap-3">
          <span data-testid="chart-readout-date">
            {when(bar.time, interval)}
            {newest && <span className="text-slate-500"> · {bar.partial ? 'แท่งยังไม่ปิด' : 'ล่าสุด'}</span>}
          </span>
          <b className={`font-mono text-xs tabular-nums ${tone}`} data-testid="chart-readout-change">{change}</b>
        </div>
        <dl className="grid grid-cols-4 gap-x-2 sm:flex sm:gap-x-3" data-testid="chart-readout-ohlc">
          {([['เปิด', bar.open], ['สูง', bar.high], ['ต่ำ', bar.low], ['ปิด', bar.close]] as const).map(([label, value]) => (
            <div key={label} className="min-w-0 sm:flex sm:gap-1">
              <dt>{label}</dt>
              <dd className="font-mono tabular-nums text-slate-100">{price(value)}</dd>
            </div>
          ))}
        </dl>
        <p data-testid="chart-readout-volume">
          วอลุ่ม <span className="font-mono tabular-nums text-slate-100">{bar.volume == null ? 'ไม่มีข้อมูล' : compact.format(bar.volume)}</span>
          {volumeRatio != null && <> · <span className="font-mono tabular-nums text-slate-100">{volumeRatio.toFixed(2)}</span> เท่าของเฉลี่ย {volumeAverageLabel(interval)}</>}
        </p>
      </div>
      {studies.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-0.5" data-testid="chart-readout-studies">
          {studies.map((study) => {
            const value = study.points.find((point) => point.time === bar.time)?.value;
            return (
              <li key={study.id} className="whitespace-nowrap" data-testid={`chart-readout-${study.id}`}>
                <span aria-hidden="true" className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ backgroundColor: study.color }} />
                {study.label} <span className="font-mono tabular-nums text-slate-100">{value == null ? '—' : formatPrice(value, { precision: study.precision })}</span>
              </li>
            );
          })}
        </ul>
      )}
      {transformed && <p className="text-slate-500">ตัวเลขเป็นราคาจริง ไม่ใช่ค่าที่แปลงเป็น Heikin-Ashi</p>}
    </div>
  );
}
