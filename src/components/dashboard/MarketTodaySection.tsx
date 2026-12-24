'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useEntryState } from '@/src/hooks/useEntryState';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import { BoardSparkline, MOVE_TEXT } from '@/src/components/market/BoardCharts';
import { RangePicker, YearPosition } from '@/src/components/market/RangeControls';
import { stockDetailHref } from '@/src/lib/instruments/routes';
import { BOARD_INSTRUMENTS, type BoardGroup, type BoardInstrument } from '@/src/lib/market-overview/board-catalog';
import type { BoardItem, BoardRange, MarketBoard } from '@/src/lib/market-overview/board-types';
import {
  NO_DATA, RANGE_LABEL, boardCardStatus, boardChange, boardMeaning, boardMove, boardNumber, boardStatusLine,
} from '@/src/lib/market-overview/board-words';
import { cn } from '@/src/utils/cn';

/**
 * ตลาดวันนี้: one line that says what happened, then the markets behind it.
 *
 * Every market is a link to its own page. On a phone each is a full-width row,
 * so nothing is hidden past the edge of the screen; from `sm` up the same
 * markup becomes a card. The percentage, its colour and the line are all drawn
 * from one series, so they cannot disagree.
 */

const GROUPS: ReadonlyArray<{ group: BoardGroup; title: string; width: string; columns: string }> = [
  { group: 'stocks', title: 'หุ้น', width: 'lg:col-span-12', columns: 'sm:grid-cols-2 lg:grid-cols-4' },
  { group: 'fear', title: 'ความกังวลของตลาด', width: 'lg:col-span-4', columns: 'sm:grid-cols-1' },
  { group: 'rates', title: 'ดอกเบี้ยและดอลลาร์', width: 'lg:col-span-8', columns: 'sm:grid-cols-2' },
  { group: 'goods', title: 'ทองและสินค้าอื่น', width: 'lg:col-span-12', columns: 'sm:grid-cols-2 lg:grid-cols-5' },
  { group: 'extra', title: 'ราคาล่วงหน้าและเงินบาท', width: 'lg:col-span-12', columns: 'sm:grid-cols-3' },
];

function MarketCard({ instrument, item, range, now }: {
  instrument: BoardInstrument;
  item: BoardItem | undefined;
  range: BoardRange;
  now: string;
}) {
  const series = item?.series[range] ?? null;
  const change = boardChange(instrument, series);
  const meaning = boardMeaning(instrument, series);
  const price = boardNumber(instrument, item?.price ?? null);
  const move = boardMove(instrument, series);
  return (
    <Link
      href={stockDetailHref(instrument.symbol)}
      aria-label={`${instrument.name} ${instrument.summary} ${price}${series ? ` ${change} ${RANGE_LABEL[range]}` : ''} ดูรายละเอียด`}
      data-testid={`market-card-${instrument.key}`}
      /* Space opens it as well as Enter, as on every card that is a link. */
      onKeyDown={(event) => {
        if (event.key !== ' ' && event.key !== 'Spacebar') return;
        event.preventDefault();
        event.currentTarget.click();
      }}
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)_4rem_5.75rem] items-center gap-x-3 px-4 py-3',
        'sm:flex sm:flex-col sm:items-stretch sm:rounded-[var(--radius-panel)] sm:bg-[var(--surface)] sm:p-4',
        'panel-interactive hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] active:bg-[var(--surface-selected)]',
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {instrument.logoUrl && (
          <InstrumentLogo
            symbol={instrument.symbol} companyName={instrument.name}
            logoUrl={instrument.logoUrl} size={16} appearance="plain"
          />
        )}
        <strong className="min-w-0 text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]">
          {instrument.name}
        </strong>
      </span>
      <BoardSparkline instrument={instrument} series={series} className="h-8 w-full sm:order-3 sm:mt-3 sm:h-10" />
      <span className="min-w-0 text-right sm:text-left">
        <span className="block text-[length:var(--text-body)] font-bold leading-[var(--leading-thai)] tabular-nums text-[var(--text)] sm:text-lg">
          {price}
        </span>
        {/* With no price either, saying it once is enough. */}
        {(series || price !== NO_DATA) && (
          <span
            className={cn('block text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] tabular-nums', MOVE_TEXT[move])}
            data-move={move}
            data-testid={`market-change-${instrument.key}`}
          >
            {change}
          </span>
        )}
      </span>
      <span className="col-span-3 mt-0.5 home-caption sm:order-2">
        {[meaning, instrument.summary, item?.asOf ? boardCardStatus(item, now) : null].filter(Boolean).join(' · ')
    // Keep "03:15 น." and "10 นาที" whole when the line wraps.
    .replace(/ (?=น\.|นาที)/g, '\u00a0')}
      </span>
      {range === '1Y' && item && (
        <YearPosition instrument={instrument} item={item} className="col-span-3 mx-1.5 mt-3 sm:order-4" />
      )}
    </Link>
  );
}

export function MarketTodayStrip({ board }: { board: MarketBoard | null }) {
  const [range, setRange] = useEntryState<BoardRange>('market-range', '1D');
  if (!board) {
    return (
      <p className="home-card p-4 text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]" data-testid="market-today-empty">
        ยังดึงข้อมูลตลาดไม่ได้ในตอนนี้ กดปุ่มโหลดใหม่ด้านบนเพื่อลองอีกครั้ง
      </p>
    );
  }
  const lead = board.items.SPX;
  return (
    <div className="min-w-0" data-testid="market-today-strip">
      {board.headline && (
        <p
          className="text-[length:var(--text-body)] font-semibold leading-[var(--leading-thai)] text-[var(--text)]"
          data-testid="market-today-sentence"
        >
          {board.headline.title}
        </p>
      )}
      {board.headline?.detail && (
        <p
          className="text-[length:var(--text-body)] leading-[var(--leading-thai)] text-[var(--text-secondary)]"
          data-testid="market-today-backdrop"
        >
          {board.headline.detail}
        </p>
      )}
      {lead?.asOf && (
        <p className="home-caption" data-testid="market-today-status">
          หุ้นสหรัฐฯ: {boardStatusLine(lead, board.generatedAt)}
        </p>
      )}
      <div className="mt-3 max-w-md"><RangePicker value={range} onChange={setRange} /></div>
      {/* The headline stays about today; this line says the numbers below are not. */}
      {range !== '1D' && (
        <p className="mt-2 home-caption" role="status" data-testid="market-range-note">
          ตัวเลขและกราฟด้านล่างเทียบกับราคาปิดเมื่อ {RANGE_LABEL[range]}ก่อน ไม่ใช่ของวันนี้
        </p>
      )}
      <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-12 lg:gap-x-2" data-testid="market-today-assets">
        {GROUPS.map(({ group, title, width, columns }) => (
          <section key={group} className={cn('min-w-0', width)} data-testid={`market-group-${group}`}>
            <h3 className="mb-1.5 text-[length:var(--text-caption)] font-semibold leading-[var(--leading-thai)] text-[var(--text-secondary)]">
              {title}
            </h3>
            <div className={cn(
              'home-card divide-y divide-[var(--hairline)] overflow-hidden',
              'sm:grid sm:gap-2 sm:divide-y-0 sm:overflow-visible sm:bg-transparent',
              columns,
            )}
            >
              {BOARD_INSTRUMENTS.filter((instrument) => instrument.group === group).map((instrument) => (
                <MarketCard
                  key={instrument.key} instrument={instrument} item={board.items[instrument.key]}
                  range={range} now={board.generatedAt}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** The skeleton, at the height the rows actually occupy. */
export function MarketTodaySkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="กำลังโหลดข้อมูลตลาด">
      <div className="h-6 w-2/3 animate-pulse rounded-[var(--radius-mark)] bg-[var(--surface)] motion-reduce:animate-none" />
      <div className="space-y-2 sm:grid sm:grid-cols-2 sm:gap-2 sm:space-y-0 lg:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="h-20 animate-pulse rounded-[var(--radius-panel)] bg-[var(--surface)] motion-reduce:animate-none sm:h-44" />
        ))}
      </div>
    </div>
  );
}
