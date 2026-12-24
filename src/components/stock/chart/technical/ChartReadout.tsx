'use client';

import type { ReactNode } from 'react';
import { readBar, volumeAverageLabel } from '@/src/lib/analytics/bar-readout';
import type { CanonicalBar } from '@/src/lib/analytics/canonical-bars';
import { barTimeZone, thaiBarDay } from '@/src/lib/analytics/trading-day';
import type { CandleInterval } from '@/src/lib/market-data/candles/contracts';
import { formatPrice } from '@/src/utils/format';
import { RESISTANCE_TEXT, SUPPORT_TEXT } from './SupportResistancePanel';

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
  if (interval === 'Month') return new Date(time * 1_000).toLocaleDateString('th-TH', { month: 'short', year: 'numeric', timeZone: barTimeZone(time) });
  const clock = new Date(time * 1_000).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: barTimeZone(time) });
  return `${thaiBarDay(time)} ${clock}`;
}

/**
 * The values of the bar being pointed at, or of the newest one. It sits above
 * the plot, in flow, so no number ever covers a candle. The same items are always
 * present: a strip that grew mid-hover would move the chart under the finger.
 */
export function ChartReadout({ bars, time, interval, precision, scale = 1, studies, children }: {
  bars: readonly CanonicalBar[];
  /** Epoch seconds of the bar pointed at; `null` shows the newest. */
  time: number | null;
  interval: CandleInterval;
  precision: number;
  /** Shown price ÷ bar price; the studies arrive already converted. */
  scale?: number;
  studies: readonly ReadoutStudy[];
  /** More items for the same line, such as a benchmark being compared. */
  children?: ReactNode;
}) {
  const readout = readBar(bars, time);
  if (!readout) return null;
  const { bar, changePct, volumeRatio } = readout;
  const price = (value: number) => formatPrice(value * scale, { precision });
  const tone = changePct == null || changePct === 0 ? '' : changePct > 0 ? SUPPORT_TEXT : RESISTANCE_TEXT;
  const item = 'whitespace-nowrap';
  const number = 'text-[var(--text)]';
  return (
    <div
      className="flex flex-wrap gap-x-4 gap-y-0.5 px-4 text-[13px] leading-normal tabular-nums text-[var(--text-secondary)]"
      data-testid="chart-readout"
      data-bar={bar.time}
    >
      <span className={item} data-testid="chart-readout-date">
        {when(bar.time, interval)}{bar.partial && ' · แท่งยังไม่ปิด'}{' '}
        <span className={tone} data-testid="chart-readout-change">{changePct == null ? '—' : `${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}%`}</span>
      </span>
      {([['เปิด', bar.open], ['สูง', bar.high], ['ต่ำ', bar.low], ['ปิด', bar.close]] as const).map(([label, value]) => (
        <span key={label} className={item}>{label} <span className={number}>{price(value)}</span></span>
      ))}
      <span className={item} data-testid="chart-readout-volume" title={`เทียบกับเฉลี่ย ${volumeAverageLabel(interval)}`}>
        วอลุ่ม <span className={number}>{bar.volume == null ? 'ไม่มีข้อมูล' : compact.format(bar.volume)}{volumeRatio != null && ` (${volumeRatio.toFixed(2)} เท่า)`}</span>
      </span>
      {studies.map((study) => {
        const value = study.points.find((point) => point.time === bar.time)?.value;
        return (
          <span key={study.id} className={item} style={{ color: `color-mix(in srgb, ${study.color} 75%, var(--text))` }} data-testid={`chart-readout-${study.id}`}>
            {study.label} {value == null ? '—' : formatPrice(value, { precision: study.precision })}
          </span>
        );
      })}
      {children}
    </div>
  );
}
