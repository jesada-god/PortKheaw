'use client';

import type { YearRange } from '@/src/lib/stock-detail/key-figures-view';
import { usePriceDisplay } from './price-display';

/** Where today's price stands between the lowest and highest of 52 weeks. */
export function YearRangeBar({ range, price, currency }: {
  range: YearRange;
  /** The price in the header. */
  price: number;
  currency: string | null;
}) {
  const { format } = usePriceDisplay(currency);
  const below = range.belowHighPercent;
  const summary = below < 0.05 ? 'อยู่ที่จุดสูงสุด' : `ต่ำกว่าจุดสูงสุด ${below.toFixed(1)}%`;
  return (
    <section
      aria-label="ช่วงราคา 52 สัปดาห์"
      data-testid="year-range"
      className="rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-[var(--text)]">ช่วงราคา 52 สัปดาห์</h2>
        <p data-testid="year-range-summary" className="text-sm tabular-nums text-[var(--text-secondary)]">{summary}</p>
      </div>
      <div
        role="img"
        aria-label={`ราคาปัจจุบัน ${format(price)} อยู่ที่ ${range.position.toFixed(0)}% ของช่วง`}
        className="relative mx-1.5 my-4 h-1.5 rounded-full bg-[var(--surface-hover)]"
      >
        <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)] opacity-40" style={{ width: `${range.position}%` }} />
        <span
          data-testid="year-range-marker"
          className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--surface)] bg-[var(--accent)]"
          style={{ left: `${range.position}%` }}
        />
      </div>
      <dl className="flex justify-between gap-3 text-sm tabular-nums">
        <div className="min-w-0">
          <dt className="text-xs text-[var(--text-muted)]">ต่ำสุด</dt>
          <dd className="text-[var(--text)]">{format(range.low)}</dd>
        </div>
        <div className="min-w-0 text-right">
          <dt className="text-xs text-[var(--text-muted)]">สูงสุด</dt>
          <dd className="text-[var(--text)]">{format(range.high)}</dd>
        </div>
      </dl>
    </section>
  );
}
