'use client';

import { useState } from 'react';
import { useEntryState } from '@/src/hooks/useEntryState';
import { boardInstrumentByKey } from '@/src/lib/market-overview/board-catalog';
import type { BoardItem, BoardRange } from '@/src/lib/market-overview/board-types';
import {
  NO_DATA, RANGE_LABEL, boardBaseText, boardChange, boardMeaning, boardMove, boardNumber, boardStatusLine,
} from '@/src/lib/market-overview/board-words';
import { cn } from '@/src/utils/cn';
import { BoardChart, MOVE_TEXT } from './BoardCharts';
import { RangePicker, YearPosition } from './RangeControls';

function LowHigh({ label, low, high, format, testId }: {
  label: string; low: number | null; high: number | null; format: (value: number) => string; testId: string;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 py-3" data-testid={testId}>
      <dt className="text-[var(--text-secondary)]">{label}</dt>
      <dd className="font-semibold tabular-nums text-[var(--text)]">
        {low === null || high === null ? NO_DATA : `${format(low)} – ${format(high)}`}
      </dd>
    </div>
  );
}

/**
 * One market, explained: how far it moved, the line, the day and year ranges,
 * and what it is. No company fields appear here, because none of these is one.
 */
export function MarketPanel({ item, now, showPrice = false }: {
  item: BoardItem;
  /** When the server read it, so times render the same on both sides. */
  now: string;
  /** The stock page already prints the price in its own header. */
  showPrice?: boolean;
}) {
  const instrument = boardInstrumentByKey(item.key);
  const [range, setRange] = useEntryState<BoardRange>('board-range', '1D');
  const series = item.series[range];
  const meaning = boardMeaning(instrument, series);
  const format = (value: number) => boardNumber(instrument, value);

  return (
    <div className="space-y-4" data-testid={`market-panel-${item.key}`}>
      <section className="home-card min-w-0 p-4 sm:p-5">
        {showPrice && (
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="home-display" data-testid="market-panel-price">{boardNumber(instrument, item.price)}</span>
            {instrument.unit && item.price !== null && <span className="home-caption">{instrument.unit}</span>}
          </p>
        )}
        <p className={cn('text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] tabular-nums', MOVE_TEXT[boardMove(instrument, series)])}>
          <span data-testid="market-panel-change">{boardChange(instrument, series)}</span>
          <span className="font-normal text-[var(--text-secondary)]"> · {RANGE_LABEL[range]}{meaning ? ` · ${meaning}` : ''}</span>
        </p>
        <p className="home-caption">
          {series ? boardBaseText(range, series) : item.price === null
            ? 'ดึงราคาไม่ได้ในตอนนี้ กรุณาลองใหม่อีกครั้ง'
            : range === '1D'
              ? 'ยังไม่มีราคาปิดวันก่อนที่ยืนยันได้ จึงไม่แสดงเปอร์เซ็นต์'
              : 'ยังไม่มีราคาย้อนหลังที่ยืนยันได้สำหรับช่วงนี้'}
        </p>
        <div className="mt-3"><RangePicker value={range} onChange={setRange} /></div>
        {series && series.points.length > 1 && (
          <div className="mt-4"><BoardChart key={range} instrument={instrument} series={series} range={range} now={now} /></div>
        )}
        {instrument.clock === 'futures' && range === '1Y' && series && (
          <p className="mt-3 home-caption">
            กราฟ 1 ปีต่อราคาจากสัญญาหลายเดือนเข้าด้วยกัน ช่วงที่เปลี่ยนสัญญาราคาจึงอาจกระโดดเล็กน้อย
          </p>
        )}
        <p className="mt-3 home-caption" data-testid="market-panel-status">{boardStatusLine(item, now)}</p>
      </section>

      <section className="home-card min-w-0 px-4 py-1 text-[length:var(--text-body)] leading-[var(--leading-thai)] sm:px-5">
        <dl className="divide-y divide-[var(--hairline)]">
          <LowHigh label="ต่ำสุด – สูงสุดของวัน" low={item.dayLow} high={item.dayHigh} format={format} testId="market-panel-day" />
          <LowHigh label="ต่ำสุด – สูงสุดในรอบ 1 ปี" low={item.yearLow} high={item.yearHigh} format={format} testId="market-panel-year" />
        </dl>
        <YearPosition instrument={instrument} item={item} className="mx-1.5 pb-4 pt-1" />
      </section>

      <section className="home-card min-w-0 p-4 sm:p-5">
        <h2 className="home-title">{instrument.name} คืออะไร</h2>
        <div className="mt-2 max-w-prose space-y-2 text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]">
          {instrument.about.map((sentence) => <p key={sentence}>{sentence}</p>)}
        </div>
      </section>
    </div>
  );
}
