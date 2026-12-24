'use client';

import { useState } from 'react';
import {
  formatAmount, netMargin, periodEndText, periodName,
} from '@/src/lib/financials/presentation';
import type { StatementPeriod } from '@/src/lib/financials/types';

const HEIGHT = 200;

/** 1, 2, 2.5 or 5 times a power of ten: the steps a reader can add up. */
function niceStep(range: number): number {
  const rough = range / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5].find((step) => step * power >= rough) ?? 10) * power;
}

/**
 * Revenue beside net income on ONE axis, so their heights can be compared.
 *
 * Net income carries the accent because it is what is left of the revenue next
 * to it; revenue is the neutral context. The period under the pointer, focus or
 * finger is written out above the bars, which works where there is no hover.
 */
export function RevenueIncomeChart({ periods, currency }: { periods: StatementPeriod[]; currency: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const shown = periods.find((period) => period.periodEnd === selected) ?? periods.at(-1)!;
  const values = periods.flatMap((period) => [period.values.revenue ?? 0, period.values.netIncome ?? 0]);
  const highest = Math.max(0, ...values);
  const lowest = Math.min(0, ...values);
  if (highest === lowest) return null;
  const step = niceStep(highest - lowest);
  const top = Math.ceil(highest / step) * step;
  const bottom = Math.floor(lowest / step) * step;
  const y = (value: number) => (top - value) / (top - bottom) * HEIGHT;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, index) => bottom + index * step);
  const margin = netMargin(shown);

  const bar = (value: number | undefined, color: string) => {
    if (value === undefined) return <span className="w-[clamp(8px,30%,24px)]" />;
    const from = y(Math.max(0, value));
    const height = Math.max(value === 0 ? 0 : 1, Math.abs(y(value) - y(0)));
    return (
      <span
        className="relative w-[clamp(8px,30%,24px)]"
        style={{ height: HEIGHT }}
      >
        <span
          className={`absolute inset-x-0 ${value >= 0 ? 'rounded-t-[4px]' : 'rounded-b-[4px]'}`}
          style={{ top: from, height, background: color }}
        />
      </span>
    );
  };

  return (
    <figure className="min-w-0" data-testid="financials-chart">
      <figcaption className="min-h-16 text-sm leading-6">
        <p className="text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text)]">{periodName(shown)}</span> · {periodEndText(shown)}
        </p>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[var(--text)]">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-[var(--financials-revenue)]" />
            รายได้ {formatAmount(shown.values.revenue, currency)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-[var(--accent)]" />
            กำไรสุทธิ {formatAmount(shown.values.netIncome, currency)}
          </span>
          {margin !== null && <span className="text-[var(--text-muted)]">อัตรากำไร {margin.toFixed(1)}%</span>}
        </p>
      </figcaption>
      <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <div aria-hidden="true" className="relative w-[4.75rem] text-right text-[13px] tabular-nums text-[var(--text-muted)]" style={{ height: HEIGHT }}>
          {ticks.map((tick) => (
            <span key={tick} className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top: y(tick) }}>
              {tick === 0 ? '0' : formatAmount(tick, null, step / 1e9 % 1 === 0 || step < 1e9 ? 0 : 1)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0">
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden="true"
              className={`absolute inset-x-0 h-px ${tick === 0 ? 'bg-[var(--border-strong)]' : 'bg-[var(--hairline)]'}`}
              style={{ top: y(tick) }}
            />
          ))}
          <div className="relative flex min-w-0">
            {periods.map((period) => {
              const active = period.periodEnd === shown.periodEnd;
              return (
                <button
                  key={period.periodEnd}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${periodName(period)} ${periodEndText(period)} รายได้ ${formatAmount(period.values.revenue, currency)} กำไรสุทธิ ${formatAmount(period.values.netIncome, currency)}`}
                  onClick={() => setSelected(period.periodEnd)}
                  onFocus={() => setSelected(period.periodEnd)}
                  onPointerEnter={(event) => { if (event.pointerType === 'mouse') setSelected(period.periodEnd); }}
                  className={`min-w-0 flex-1 rounded-[var(--radius-mark)] pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${active ? 'bg-[var(--flat-soft)]' : ''}`}
                >
                  <span className="flex justify-center gap-0.5" style={{ height: HEIGHT }}>
                    {bar(period.values.revenue, 'var(--financials-revenue)')}
                    {bar(period.values.netIncome, 'var(--accent)')}
                  </span>
                  <span className={`mt-1.5 block text-[13px] leading-4 tabular-nums ${active ? 'font-semibold text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>
                    {period.fiscalQuarter !== null && <span className="block">Q{period.fiscalQuarter}</span>}
                    FY{String(period.fiscalYear).slice(-2)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </figure>
  );
}
