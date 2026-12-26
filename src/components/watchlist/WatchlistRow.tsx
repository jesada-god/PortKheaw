'use client';

import Link from 'next/link';
import { ArrowUpToLine, ListChecks, MoreHorizontal, Pin, Trash2 } from 'lucide-react';
import { MiniLine, previousCloseOf } from '@/src/components/dashboard/MiniLine';
import { changePill, formatNumber, percentTone, signed } from '@/src/components/dashboard/overview-ui';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import { opensPeek } from '@/src/components/instruments/StockPeekSheet';
import { StatusMark } from '@/src/components/ui/StatusLabel';
import { displayCompanyName } from '@/src/lib/instruments/display-name';
import { stockDetailHref } from '@/src/lib/instruments/routes';
import { isStrongMove } from '@/src/lib/presentation/move';
import { STATUS_PRESENTATION } from '@/src/lib/presentation/status';
import { EARNINGS_NOTICE_DAYS } from '@/src/lib/watchlist/context';
import type { ValueBand } from '@/src/lib/valuation/bands';
import { comparedToBand, roundedEstimate } from '@/src/lib/valuation/presentation';
import type { WatchlistRow as RowData } from '@/src/lib/watchlist/rows';

/** `loading` until the signals arrive; `none` when the plan does not cover this stock. */
export type TrendState = 'loading' | 'ready' | 'none';

export const reportsSoon = (row: RowData) => (
  row.expanded.earningsDays !== null && row.expanded.earningsDays <= EARNINGS_NOTICE_DAYS
);

/** The day's change and price in the shape the mini chart measures its dashed line from. */
export const lineOf = (row: RowData) => ({ price: row.price, change: row.day.change });

export function priceText(row: RowData): string {
  if (row.price === null) return 'ยังไม่มีราคา';
  // Nearly every row is in dollars, so only the exceptions say so.
  return row.currency === 'USD' ? formatNumber(row.price) : `${formatNumber(row.price)} ${row.currency}`;
}

export function percentText(row: RowData): string {
  return row.day.changePercent === null ? '–' : signed(row.day.changePercent, '%');
}

export function TrendMark({ row }: { row: RowData }) {
  return (
    <span
      className="inline-flex items-baseline gap-1.5 whitespace-nowrap text-xs"
      style={{ color: `var(${STATUS_PRESENTATION[row.trend.level].token})` }}
    >
      <StatusMark level={row.trend.level} />
      <span className="font-semibold">{row.trend.word}</span>
    </span>
  );
}

function TrendCell({ row, trend }: { row: RowData; trend: TrendState }) {
  if (trend === 'ready') return <TrendMark row={row} />;
  return trend === 'loading' && (
    <span aria-hidden="true" className="block h-3 w-16 animate-pulse rounded-full bg-[var(--surface-elevated)] motion-reduce:animate-none" />
  );
}

const grid = (withTrend: boolean) => (
  `grid grid-cols-[36px_minmax(0,1fr)_56px_minmax(76px,auto)] items-center gap-3 ${withTrend
    ? 'md:grid-cols-[36px_minmax(0,1fr)_120px_120px_110px]'
    : 'md:grid-cols-[36px_minmax(0,1fr)_160px_110px]'}`
);

/**
 * One stock: who it is, the shape of the day, the price and the day's move.
 *
 * The row is a link. On a phone a plain tap opens the sheet first; a wide screen goes
 * to the stock page, and its ⋯ button opens the same sheet.
 */
export function WatchlistRow({ row, line, trend, withTrend, onPeek }: {
  row: RowData;
  line: number[];
  trend: TrendState;
  withTrend: boolean;
  onPeek: () => void;
}) {
  const days = row.expanded.earningsDays;
  return (
    <li className="flex min-w-0 items-center hover:bg-[var(--surface-hover)]" data-symbol={row.symbol} data-testid={`watchlist-row-${row.symbol}`}>
      <Link
        href={stockDetailHref(row.symbol)}
        prefetch={false}
        onClick={(event) => {
          if (!opensPeek(event)) return;
          event.preventDefault();
          onPeek();
        }}
        data-testid={`watchlist-open-${row.symbol}`}
        className={`press-row min-h-16 min-w-0 flex-1 py-2 pl-3.5 pr-3.5 md:pr-1 ${grid(withTrend)} focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]`}
      >
        <InstrumentLogo symbol={row.symbol} companyName={row.companyName} logoUrl={row.logoUrl} size={36} appearance="plain" />
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5">
            <strong className="truncate text-sm font-bold text-[var(--text)]">{row.symbol}</strong>
            {row.pinned && <Pin size={12} role="img" aria-label="ปักหมุดอยู่" className="shrink-0 text-[var(--text-muted)]" />}
          </span>
          {reportsSoon(row) ? (
            <span className="mt-0.5 inline-block whitespace-nowrap rounded-full bg-[var(--accent-soft)] px-2 text-[11px] font-semibold leading-5 text-[var(--accent)]" data-testid={`watchlist-earnings-${row.symbol}`}>
              {days === 0 ? 'งบวันนี้' : `งบอีก ${days} วัน`}
            </span>
          ) : (
            <span className="block truncate text-xs text-[var(--text-muted)]" title={row.companyName}>{displayCompanyName(row.companyName)}</span>
          )}
          {/* A phone has no room for the column, so the same word sits under the name. */}
          {withTrend && trend !== 'none' && (
            <span className="-mr-2 flex h-4 items-center overflow-hidden md:hidden" data-testid={`watchlist-trend-phone-${row.symbol}`}>
              <TrendCell row={row} trend={trend} />
            </span>
          )}
        </span>
        <MiniLine values={line} previousClose={previousCloseOf(lineOf(row))} changePercent={row.day.changePercent} className="h-7 md:h-9" />
        {withTrend && (
          <span className="hidden md:block" data-testid={`watchlist-trend-${row.symbol}`}>
            <TrendCell row={row} trend={trend} />
          </span>
        )}
        <span className="min-w-0 text-right">
          <span className="block whitespace-nowrap text-sm font-semibold tabular-nums text-[var(--text)]">{priceText(row)}</span>
          <span className={`inline-block whitespace-nowrap rounded-full text-xs font-semibold leading-5 tabular-nums ${
            isStrongMove(row.day.changePercent) ? `px-2 ${changePill(row.day.changePercent)}` : percentTone(row.day.changePercent)
          }`}>
            {percentText(row)}
          </span>
        </span>
      </Link>
      <button
        type="button"
        onClick={onPeek}
        aria-label={`ตัวเลือกของ ${row.symbol}`}
        aria-haspopup="dialog"
        data-testid={`watchlist-more-${row.symbol}`}
        className="mr-1 hidden min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text)] md:flex"
      >
        <MoreHorizontal size={18} />
      </button>
    </li>
  );
}

/** A stock that was just added and has no price yet. */
export function WatchlistRowPending({ symbol }: { symbol: string }) {
  return (
    <li className="flex min-h-16 items-center gap-3 px-3.5 py-2" data-testid={`watchlist-row-pending-${symbol}`}>
      <InstrumentLogo symbol={symbol} companyName={symbol} logoUrl={null} size={36} appearance="plain" />
      <strong className="flex-1 text-sm font-bold text-[var(--text)]">{symbol}</strong>
      <span className="text-xs text-[var(--text-muted)]">กำลังโหลดราคา…</span>
    </li>
  );
}

const level = (value: number | null) => (value === null ? 'ยังไม่มีข้อมูล' : formatNumber(value));

/** The sheet's lower half: the numbers a row leaves out, then what can be done with the stock. */
export function WatchlistRowDetail({ row, trend, band, onChoose, onPin, onTop, onRemove }: {
  row: RowData;
  trend: TrendState;
  /** Fair-value range in dollars. */
  band?: ValueBand;
  onChoose: () => void;
  onPin: () => void;
  /** Absent when it is first already. The way to arrange a list without dragging. */
  onTop?: () => void;
  onRemove: () => void;
}) {
  const { support, resistance, volume, earningsDays } = row.expanded;
  const standing = band && row.currency === 'USD' ? comparedToBand(band, row.price) : null;
  const estimate = (value: number) => { const { value: rounded, digits } = roundedEstimate(value, 1); return formatNumber(rounded, digits); };
  const waiting = trend === 'loading' ? 'กำลังโหลด…' : null;
  const facts: [string, string][] = [
    // Support and resistance come from the paid signal, so a plan without it has no empty cells to read.
    ...(trend === 'none' ? [] : [
      ['แนวรับ', waiting ?? level(support)],
      ['แนวต้าน', waiting ?? level(resistance)],
    ] as [string, string][]),
    ['ปริมาณซื้อขาย', volume === null ? 'ยังไม่มีข้อมูล' : volume.toLocaleString('en-US')],
    ['ประกาศผลประกอบการ', earningsDays === null ? 'ยังไม่มีกำหนด' : earningsDays === 0 ? 'วันนี้' : `อีก ${earningsDays} วัน`],
  ];
  const action = 'press flex min-h-16 flex-col items-center justify-center gap-1 rounded-[var(--radius-control)] border border-[var(--border)] px-1 text-xs font-semibold';
  return (
    <div className="space-y-4" data-testid={`watchlist-detail-${row.symbol}`}>
      <div className="rounded-[var(--radius-control)] bg-[var(--surface-elevated)] p-3.5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[11px] text-[var(--text-muted)]">{label}</dt>
              <dd className="figure-data truncate text-sm text-[var(--text)]">{value}</dd>
            </div>
          ))}
          {band && standing && (
            <div className="col-span-2 min-w-0" data-testid={`watchlist-value-${row.symbol}`}>
              <dt className="text-[11px] text-[var(--text-muted)]">มูลค่าเหมาะสม</dt>
              <dd className="text-sm text-[var(--text)]">
                <span className="figure-data">{estimate(band.low)} – {estimate(band.high)}</span>
                <span className="block text-xs text-[var(--text-secondary)]">{standing}</span>
              </dd>
            </div>
          )}
        </dl>
        <p className="mt-2 text-[11px] text-[var(--text-muted)]">{row.day.copy.caption}</p>
      </div>
      <div className={`grid gap-2 ${onTop ? 'grid-cols-2' : 'grid-cols-3'}`}>
        <button type="button" onClick={onChoose} data-testid={`watchlist-choose-${row.symbol}`} className={`${action} text-[var(--text)]`}>
          <ListChecks size={18} aria-hidden="true" /> เลือกรายการ
        </button>
        <button type="button" onClick={onPin} aria-pressed={row.pinned} data-testid={`watchlist-pin-${row.symbol}`} className={`${action} ${row.pinned ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>
          <Pin size={18} aria-hidden="true" fill={row.pinned ? 'currentColor' : 'none'} /> {row.pinned ? 'เลิกปักหมุด' : 'ปักหมุดหน้าแรก'}
        </button>
        {onTop && (
          <button type="button" onClick={onTop} data-testid={`watchlist-top-${row.symbol}`} className={`${action} text-[var(--text)]`}>
            <ArrowUpToLine size={18} aria-hidden="true" /> ย้ายขึ้นบนสุด
          </button>
        )}
        <button type="button" onClick={onRemove} data-testid={`watchlist-remove-${row.symbol}`} className={`${action} text-[var(--negative)]`}>
          <Trash2 size={18} aria-hidden="true" /> เอาออก
        </button>
      </div>
    </div>
  );
}
