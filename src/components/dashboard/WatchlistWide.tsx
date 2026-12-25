import Link from 'next/link';
import { InstrumentLogo } from '@/src/components/instruments/InstrumentLogo';
import { displayCompanyName } from '@/src/lib/instruments/display-name';
import { stockDetailHref } from '@/src/lib/instruments/routes';
import type { OverviewPrice } from '@/src/lib/overview/types';
import { isStrongMove } from '@/src/lib/presentation/move';
import { MiniLine, previousCloseOf } from './MiniLine';
import { changePill, formatNumber, percentTone, signed } from './overview-ui';

/** Below this many stocks the list is short enough to read without a lead. */
const MIN_ITEMS_FOR_LEAD = 4;

/**
 * The two strongest moves of the day, up or down, and everything else in the
 * reader's own order. No lead when the list is short, or when fewer than two
 * stocks have a percentage to rank by.
 */
export function splitWatchlist(items: OverviewPrice[]): { lead: OverviewPrice[]; rest: OverviewPrice[] } {
  if (items.length < MIN_ITEMS_FOR_LEAD) return { lead: [], rest: items };
  const lead = items
    .filter((item) => item.changePercent !== null && Number.isFinite(item.changePercent))
    .sort((a, b) => Math.abs(b.changePercent!) - Math.abs(a.changePercent!))
    .slice(0, 2);
  if (lead.length < 2) return { lead: [], rest: items };
  return { lead, rest: items.filter((item) => !lead.includes(item)) };
}

type Alerts = Record<string, number> | null | undefined;

const extendedWord = (item: OverviewPrice) => (
  item.extended?.label === 'ก่อนตลาดเปิด' ? 'ก่อนเปิด' : 'หลังปิด'
);

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]';
const BODY = 'text-[length:var(--text-body)] leading-[var(--leading-thai)]';
const CAPTION = 'text-[length:var(--text-caption)] leading-[var(--leading-thai)]';
const ROW_GRID = 'grid grid-cols-[220px_minmax(0,1fr)_110px_130px] gap-[32px]';

function Identity({ item, alerts, size }: { item: OverviewPrice; alerts?: number; size: number }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="block shrink-0 overflow-hidden rounded-full">
        <InstrumentLogo
          symbol={item.symbol}
          companyName={item.instrument.companyName}
          logoUrl={item.instrument.logoUrl}
          size={size}
          appearance="plain"
        />
      </span>
      <span className="min-w-0">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <strong className={`truncate font-semibold text-[var(--text)] ${BODY}`}>{item.symbol}</strong>
          {typeof alerts === 'number' && alerts > 0 && (
            <span className={`shrink-0 whitespace-nowrap text-[var(--text-muted)] ${CAPTION}`}>· {alerts} แจ้งเตือน</span>
          )}
        </span>
        <span className={`block truncate text-[var(--text-muted)] ${CAPTION}`} title={item.instrument.companyName}>
          {displayCompanyName(item.instrument.companyName)}
        </span>
      </span>
    </span>
  );
}

function LeadCard({ item, alerts }: { item: OverviewPrice; alerts?: number }) {
  return (
    <Link
      href={stockDetailHref(item.symbol)}
      data-testid={`watchlist-lead-${item.symbol}`}
      className={`inset block min-w-0 p-4 ${FOCUS}`}
    >
      <span className="flex min-w-0 items-start justify-between gap-4">
        <Identity item={item} alerts={alerts} size={44} />
        <span className="shrink-0 whitespace-nowrap text-right tabular-nums">
          <span className={`block text-[30px] font-bold leading-tight ${percentTone(item.changePercent)}`}>
            {signed(item.changePercent, '%')}
          </span>
          <span className={`block font-semibold text-[var(--text)] ${BODY}`}>
            {item.price === null ? 'ยังไม่มีราคา' : formatNumber(item.price)}
          </span>
          <span className={`block text-[var(--text-muted)] ${CAPTION}`}>
            {extendedWord(item)}{' '}
            {item.extended ? (
              <>
                {formatNumber(item.extended.price)}{' '}
                <span className={percentTone(item.extended.changePercent)}>{signed(item.extended.changePercent, '%')}</span>
              </>
            ) : '–'}
          </span>
        </span>
      </span>
      <span className="mt-3 block">
        <MiniLine
          values={item.sparkline}
          previousClose={previousCloseOf(item)}
          changePercent={item.changePercent}
          className="h-[84px]"
        />
      </span>
    </Link>
  );
}

function WideRow({ item, alerts, heading }: { item: OverviewPrice; alerts?: number; heading: string }) {
  const word = extendedWord(item);
  return (
    <Link
      href={stockDetailHref(item.symbol)}
      data-testid={`watchlist-wide-row-${item.symbol}`}
      className={`${ROW_GRID} min-w-0 items-center py-1.5 ${FOCUS}`}
    >
      <Identity item={item} alerts={alerts} size={36} />
      <span className="block min-w-0">
        <MiniLine
          values={item.sparkline}
          previousClose={previousCloseOf(item)}
          changePercent={item.changePercent}
          className="h-10"
        />
      </span>
      <span className="min-w-0 whitespace-nowrap text-right tabular-nums">
        <span className={`block font-semibold text-[var(--text)] ${BODY}`}>
          {item.price === null ? 'ยังไม่มีราคา' : formatNumber(item.price)}
        </span>
        <span
          className={`inline-block rounded-full font-semibold ${CAPTION} ${
            isStrongMove(item.changePercent) ? `px-2 ${changePill(item.changePercent)}` : percentTone(item.changePercent)
          }`}
        >
          {signed(item.changePercent, '%')}
        </span>
      </span>
      <span
        className="min-w-0 whitespace-nowrap text-right tabular-nums text-[var(--text-secondary)]"
        data-testid={`watchlist-wide-extended-${item.symbol}`}
      >
        <span className="sr-only">{word} </span>
        {item.extended ? (
          <>
            <span className={`block ${BODY}`}>{formatNumber(item.extended.price)}</span>
            <span className={`block ${CAPTION}`}>
              {word !== heading && <span aria-hidden="true" className="text-[var(--text-muted)]">{word} </span>}
              <span className={`font-semibold ${percentTone(item.extended.changePercent)}`}>
                {signed(item.extended.changePercent, '%')}
              </span>
            </span>
          </>
        ) : '–'}
      </span>
    </Link>
  );
}

/**
 * The watchlist from 1024px up: the day's two strongest moves as large cards,
 * then one low row per stock. Narrower screens keep their own list; CSS picks
 * between the two, so neither flashes while the page hydrates.
 */
export function WatchlistWide({ items, live = (item) => item, alertCounts, className = '' }: {
  /** As rendered; they decide which stocks lead, so cards do not trade places. */
  items: OverviewPrice[];
  /** The same stock at its price now. */
  live?: (item: OverviewPrice) => OverviewPrice;
  alertCounts?: Alerts;
  className?: string;
}) {
  const split = splitWatchlist(items);
  const lead = split.lead.map(live);
  const rest = split.rest.map(live);
  /* Before the open the same column holds the pre-market price, and says so. */
  const quoted = rest.filter((item) => item.extended);
  const heading = quoted.length > 0 && quoted.every((item) => extendedWord(item) === 'ก่อนเปิด')
    ? 'ก่อนเปิด'
    : 'หลังปิด';
  return (
    <div className={className} data-testid="watchlist-wide">
      {lead.length > 0 && (
        <div className="mt-3 grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4" data-testid="watchlist-lead">
          {lead.map((item) => <LeadCard key={item.symbol} item={item} alerts={alertCounts?.[item.symbol]} />)}
        </div>
      )}
      <div aria-hidden="true" className={`${ROW_GRID} mt-3 border-b border-[var(--hairline)] pb-1 text-[11px] leading-[var(--leading-thai)] text-[var(--text-muted)]`}>
        <span>หุ้น</span>
        <span>กราฟวันนี้</span>
        <span className="text-right">ราคา</span>
        <span className="text-right">{heading}</span>
      </div>
      <ul className="divide-y divide-[var(--hairline)]" data-testid="watchlist-wide-rows">
        {rest.map((item) => (
          <li key={item.symbol}>
            <WideRow item={item} alerts={alertCounts?.[item.symbol]} heading={heading} />
          </li>
        ))}
      </ul>
    </div>
  );
}
