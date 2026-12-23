'use client';

import { BOARD_RANGES, type BoardItem, type BoardRange } from '@/src/lib/market-overview/board-types';
import type { BoardInstrument } from '@/src/lib/market-overview/board-catalog';
import { RANGE_LABEL, boardNumber } from '@/src/lib/market-overview/board-words';
import { cn } from '@/src/utils/cn';

export function RangePicker({ value, onChange }: {
  value: BoardRange; onChange: (range: BoardRange) => void;
}) {
  return (
    <div role="group" aria-label="เลือกช่วงเวลา" className="flex rounded-[var(--radius-control)] bg-[var(--surface-elevated)] p-0.5">
      {BOARD_RANGES.map((range) => (
        <button
          key={range}
          type="button"
          aria-pressed={value === range}
          onClick={() => onChange(range)}
          data-testid={`market-range-${range}`}
          className={cn(
            'min-h-11 flex-1 whitespace-nowrap rounded-[var(--radius-control)] px-2 text-[length:var(--text-caption)] font-semibold sm:px-4',
            value === range
              ? 'bg-[var(--surface-selected)] text-[var(--text)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text)]',
          )}
        >
          {RANGE_LABEL[range]}
        </button>
      ))}
    </div>
  );
}

/**
 * Where the price sits between the year's lowest and highest.
 *
 * Gray on purpose: near the top is not "good" and near the bottom is not
 * "cheap", and a colour would say one of those.
 */
export function YearPosition({ instrument, item, className }: {
  instrument: BoardInstrument; item: BoardItem; className?: string;
}) {
  const { price, yearLow, yearHigh } = item;
  if (price === null || yearLow === null || yearHigh === null || yearHigh <= yearLow) return null;
  const percent = Math.min(100, Math.max(0, (price - yearLow) / (yearHigh - yearLow) * 100));
  const low = boardNumber(instrument, yearLow);
  const high = boardNumber(instrument, yearHigh);
  return (
    <span className={cn('block', className)} data-testid={`market-year-${instrument.key}`}>
      <span className="sr-only">{`ในรอบ 1 ปี ต่ำสุด ${low} สูงสุด ${high}`}</span>
      <span aria-hidden="true" className="relative block h-1 rounded-full bg-[var(--border-strong)]">
        <span
          className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--text)] ring-2 ring-[var(--surface)]"
          style={{ left: `${percent}%` }}
        />
      </span>
      <span aria-hidden="true" className="mt-1.5 flex flex-wrap justify-between gap-x-2 home-caption tabular-nums">
        <span>ต่ำสุด {low}</span>
        <span>สูงสุด {high}</span>
      </span>
    </span>
  );
}
