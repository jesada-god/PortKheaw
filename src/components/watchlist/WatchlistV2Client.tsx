'use client';

import { useEffect, useMemo, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { MoreHorizontal, Plus, Star } from 'lucide-react';
import {
  chooseOverviewWatchlistAction,
  createWatchlistAction,
  deleteWatchlistAction,
  renameWatchlistAction,
  setWatchlistPinAction,
} from '@/app/watchlist/actions';
import { MiniLine, previousCloseOf } from '@/src/components/dashboard/MiniLine';
import { StockPeekSheet } from '@/src/components/instruments/StockPeekSheet';
import { Button } from '@/src/components/ui/Button';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { useToast } from '@/src/components/ui/Toast';
import { percentTone } from '@/src/components/dashboard/overview-ui';
import { useEntryState } from '@/src/hooks/useEntryState';
import { useLivePrices } from '@/src/hooks/useLivePrices';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus';
import { moveOf } from '@/src/lib/presentation/move';
import { sortWatchlistRows, WATCHLIST_SORT_LABELS, type WatchlistSortKey } from '@/src/lib/watchlist/context';
import { withLivePrice } from '@/src/lib/watchlist/live';
import { checkWatchlistName, WATCHLIST_NAME_MAX } from '@/src/lib/watchlist/naming';
import type { WatchlistRow as RowData } from '@/src/lib/watchlist/rows';
import type { WatchlistSignals } from '@/src/lib/watchlist/service';
import type { WatchlistActionResult, WatchlistChoices } from '@/src/lib/watchlist/types';
import { useWatchlistPicker } from './useWatchlistPicker';
import { WatchlistAddBox } from './WatchlistAddBox';
import { WatchlistManageSheet } from './WatchlistManageSheet';
import {
  lineOf,
  percentText,
  priceText,
  reportsSoon,
  TrendMark,
  WatchlistRow,
  WatchlistRowDetail,
  WatchlistRowPending,
  type TrendState,
} from './WatchlistRow';

type Filter = 'all' | 'up' | 'down' | 'earnings';

const FILTERS: Record<Filter, (row: RowData) => boolean> = {
  all: () => true,
  up: (row) => moveOf(row.day.changePercent) === 'up',
  down: (row) => moveOf(row.day.changePercent) === 'down',
  earnings: reportsSoon,
};

/** The last answer of a promise the server is still streaming. A refresh keeps the old one until the new arrives. */
function useStreamed<T>(promise: Promise<T>): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let current = true;
    promise.then((next) => { if (current) setValue(next); }, () => undefined);
    return () => { current = false; };
  }, [promise]);
  return value;
}

/**
 * The watchlist page: pick a list, add to it, read it.
 *
 * Prices are here on arrival. The day's lines and the trends stream in after, into
 * space already kept for them, so nothing moves under the reader's thumb.
 */
export function WatchlistV2Client({
  watchlist, choices, rows: renderedRows, homeListId, showsTrend, showsEarnings, signals: streamedSignals, lines: streamedLines,
}: {
  watchlist: { id: string; name: string };
  choices: WatchlistChoices;
  rows: RowData[];
  /** The list the home page shows. */
  homeListId: string;
  showsTrend: boolean;
  /** False on a long list, where the calendar is only asked about some of it and a count would be wrong. */
  showsEarnings: boolean;
  signals: Promise<WatchlistSignals>;
  lines: Promise<Record<string, number[]>>;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const isOnline = useOnlineStatus();
  const picker = useWatchlistPicker(choices);
  const signals = useStreamed(streamedSignals);
  const lines = useStreamed(streamedLines);
  const [sort, setSort] = useEntryState<WatchlistSortKey>('watchlist-sort', 'newest');
  const [filter, setFilter] = useState<Filter>('all');
  const [peeked, setPeeked] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const [opening, setOpening] = useState(watchlist.id);
  const [switching, startSwitch] = useTransition();
  const [, startSaving] = useTransition();
  const [, nudge] = useState(0);
  /*
   * A switch that starts while a save is still answering can finish loading and then
   * sit unpainted until something else on the page updates (seen with Next 15.5 and
   * React 19.2: seven seconds, until a toast left). So something updates.
   */
  useEffect(() => {
    if (!switching) return;
    const timer = window.setInterval(() => nudge((count) => count + 1), 200);
    return () => window.clearInterval(timer);
  }, [switching]);

  const here = picker.lists.find((list) => list.id === watchlist.id);
  // A removed stock leaves at once; one just added waits for its price below.
  const symbols = useMemo(() => here?.symbols ?? renderedRows.map((row) => row.symbol), [here, renderedRows]);
  const livePrices = useLivePrices(symbols);

  // Sorted by the rendered prices, not the live ones, so rows never trade places under a thumb.
  const sorted = useMemo(() => {
    const inside = new Set(symbols);
    return sortWatchlistRows(
      renderedRows.filter((row) => inside.has(row.symbol))
        .map((row) => ({ row, symbol: row.symbol, createdAt: row.createdAt, price: row.price, changePercent: row.day.changePercent })),
      sort,
    ).map(({ row }) => row);
  }, [renderedRows, symbols, sort]);
  const rows = sorted.map((row) => withLivePrice({ ...row, ...signals?.[row.symbol] }, livePrices.get(row.symbol)));
  const known = new Set(renderedRows.map((row) => row.symbol));
  const arriving = symbols.filter((symbol) => !known.has(symbol));
  const visible = rows.filter(FILTERS[filter]);
  const count = (key: Filter) => rows.filter(FILTERS[key]).length;
  const trendOf = (row: RowData): TrendState => (
    !showsTrend ? 'none' : signals === null ? 'loading' : signals[row.symbol] ? 'ready' : 'none'
  );
  const peek = rows.find((row) => row.symbol === peeked);
  const chips: [Filter, string][] = [
    ['all', 'ทั้งหมด'], ['up', 'ขึ้น'], ['down', 'ลง'],
    ...(showsEarnings ? [['earnings', 'งบใกล้ออก']] as [Filter, string][] : []),
  ];

  function open(id: string) {
    setOpening(id);
    startSwitch(() => router.replace(`/watchlist?list=${encodeURIComponent(id)}`, { scroll: false }));
  }

  function run(action: () => Promise<WatchlistActionResult>, success: string | null, after?: (result: WatchlistActionResult & { ok: true }) => void) {
    if (!isOnline) {
      addToast({ title: 'แก้ไขรายการติดตามไม่ได้ขณะออฟไลน์', type: 'error' });
      return;
    }
    startSaving(async () => {
      const result = await action().catch((): WatchlistActionResult => (
        { ok: false, code: 'database', message: 'บันทึกรายการติดตามไม่สำเร็จ กรุณาลองอีกครั้ง' }));
      if (!result.ok) {
        addToast({ title: 'ไม่สำเร็จ', message: result.message, type: 'error' });
        return;
      }
      if (success) addToast({ title: success, type: 'success' });
      after?.(result);
    });
  }

  function submitCreate(event: FormEvent) {
    event.preventDefault();
    const checked = checkWatchlistName(draft);
    if (!checked.ok) {
      addToast({ title: 'สร้างไม่ได้', message: checked.message ?? undefined, type: 'error' });
      return;
    }
    run(() => createWatchlistAction(checked.normalized), 'สร้างรายการใหม่แล้ว', (result) => {
      setCreating(false);
      setDraft('');
      if (result.watchlistId) open(result.watchlistId);
    });
  }

  function rename(name: string) {
    const checked = checkWatchlistName(name);
    if (!checked.ok) {
      addToast({ title: 'เปลี่ยนชื่อไม่ได้', message: checked.message ?? undefined, type: 'error' });
      return;
    }
    setManaging(false);
    run(() => renameWatchlistAction(watchlist.id, checked.normalized), 'เปลี่ยนชื่อแล้ว');
  }

  return (
    <div className="space-y-3">
      {!isOnline && (
        <p className="rounded-[var(--radius-control)] border border-[var(--warning-line)] bg-[var(--warning-soft)] p-3 text-sm leading-6 text-[var(--warning)]">
          โหมดอ่านอย่างเดียวขณะออฟไลน์ — ราคาอาจเก่า และการแก้ไขรายการติดตามถูกปิดไว้
        </p>
      )}

      <div className="flex min-w-0 items-center gap-1">
        <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto [scrollbar-width:none]" role="group" aria-label="รายการติดตามของคุณ">
          {picker.lists.map((list) => (
            <button
              key={list.id}
              type="button"
              data-testid={`watchlist-tab-${list.id}`}
              data-en={`${list.name} ${list.symbols.length}`}
              onClick={() => { if (list.id !== opening) open(list.id); }}
              aria-current={list.id === watchlist.id ? 'true' : undefined}
              className={`press min-h-11 max-w-[70%] shrink-0 truncate rounded-full px-4 text-sm font-semibold ${
                list.id === opening
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text)]'
              }`}
            >
              {`${list.name} ${list.symbols.length}`}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setCreating((now) => !now)}
          aria-label="สร้างรายการใหม่"
          aria-expanded={creating}
          data-testid="watchlist-create-open"
          className="press flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--accent)] hover:bg-[var(--accent-soft)]"
        >
          <Plus size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setManaging(true)}
          aria-label="จัดการรายการ"
          aria-haspopup="dialog"
          data-testid="watchlist-manage-open"
          className="press flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <MoreHorizontal size={20} aria-hidden="true" />
        </button>
      </div>

      {creating && (
        <form onSubmit={submitCreate} className="panel flex items-center gap-2 p-3">
          <input
            id="watchlist-create-name"
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={WATCHLIST_NAME_MAX}
            aria-label="ชื่อรายการใหม่"
            placeholder="เช่น หุ้นเทคโนโลยี"
            className="min-h-11 min-w-0 flex-1 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--input-bg)] px-3 text-base text-[var(--text)]"
          />
          <Button type="submit" className="h-11" data-testid="watchlist-create-submit">สร้าง</Button>
        </form>
      )}

      <WatchlistAddBox
        inList={(symbol) => symbols.includes(symbol)}
        isPending={picker.isPending}
        onAdd={(symbol) => picker.add(watchlist.id, symbol)}
      />

      <section className={`panel min-w-0 overflow-hidden transition-opacity ${switching ? 'opacity-50' : ''}`} aria-busy={switching}>
        {symbols.length === 0 ? (
          <EmptyState mascot icon={Star} title="รายการติดตามยังว่าง" description="พิมพ์ชื่อหุ้นในช่องด้านบนเพื่อเพิ่มตัวแรก" />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-[var(--hairline)] px-2 py-1.5 sm:px-3">
              <div className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]" role="group" aria-label="กรองหุ้นที่ติดตาม">
                {chips.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    aria-pressed={filter === key}
                    data-testid={`watchlist-filter-${key}`}
                    className={`min-h-11 shrink-0 whitespace-nowrap rounded-full px-3 text-xs font-semibold tabular-nums ${
                      filter === key ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {label} {count(key)}
                  </button>
                ))}
              </div>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as WatchlistSortKey)}
                aria-label="เรียงรายการติดตาม"
                data-testid="watchlist-sort"
                className="ml-auto min-h-11 rounded-[var(--radius-control)] bg-transparent px-2 text-xs font-semibold text-[var(--text-secondary)]"
              >
                {(['newest', 'change', 'symbol', 'price'] as const).map((key) => (
                  <option key={key} value={key}>{WATCHLIST_SORT_LABELS[key]}</option>
                ))}
              </select>
            </div>
            {rows[0] && (
              <p className="px-3.5 pt-2 text-right text-[11px] text-[var(--text-muted)]" data-testid="watchlist-day-label">
                % เปลี่ยนแปลง · <span>{rows[0].day.copy.label}</span>
              </p>
            )}
            <ul className="divide-y divide-[var(--hairline)]" data-testid="watchlist-rows">
              {filter === 'all' && arriving.map((symbol) => <WatchlistRowPending key={symbol} symbol={symbol} />)}
              {visible.map((row) => (
                <WatchlistRow
                  key={row.id}
                  row={row}
                  line={lines?.[row.symbol] ?? []}
                  trend={trendOf(row)}
                  withTrend={showsTrend}
                  onPeek={() => setPeeked(row.symbol)}
                />
              ))}
            </ul>
            {visible.length === 0 && filter !== 'all' && (
              <p className="px-4 py-8 text-center text-sm text-[var(--text-secondary)]">ไม่มีหุ้นที่ตรงกับตัวกรองนี้</p>
            )}
          </>
        )}
      </section>

      <StockPeekSheet
        stock={peek ? {
          symbol: peek.symbol,
          companyName: peek.companyName,
          logoUrl: peek.logoUrl,
          price: priceText(peek),
          change: (
            <span className="flex flex-col items-end gap-0.5">
              <span className={`text-sm font-bold tabular-nums ${percentTone(peek.day.changePercent)}`}>
                {percentText(peek)}{' '}
                <span className="text-[11px] font-medium text-[var(--text-muted)]">{peek.day.copy.label}</span>
              </span>
              {trendOf(peek) === 'ready' && <TrendMark row={peek} />}
            </span>
          ),
          chart: (lines?.[peek.symbol]?.length ?? 0) > 1 && (
            <MiniLine
              values={lines![peek.symbol]!}
              previousClose={previousCloseOf(lineOf(peek))}
              changePercent={peek.day.changePercent}
              className="h-20"
            />
          ),
          details: (
            <WatchlistRowDetail
              row={peek}
              trend={trendOf(peek)}
              onChoose={() => { setPeeked(null); picker.choose(peek.symbol); }}
              onPin={() => {
                setPeeked(null);
                run(() => setWatchlistPinAction(peek.watchlistId, peek.symbol, !peek.pinned), peek.pinned ? 'เลิกปักหมุดแล้ว' : 'ปักหมุดไว้หน้าแรกแล้ว');
              }}
              onRemove={() => {
                setPeeked(null);
                void picker.remove(peek.watchlistId, peek.symbol, () => {
                  if (peek.pinned) void setWatchlistPinAction(peek.watchlistId, peek.symbol, true);
                });
              }}
            />
          ),
        } : null}
        onClose={() => setPeeked(null)}
      />
      {picker.sheet}
      <WatchlistManageSheet
        isOpen={managing}
        name={watchlist.name}
        itemCount={symbols.length}
        onHome={homeListId === watchlist.id}
        isOnlyList={picker.lists.length <= 1}
        onRename={rename}
        onShowOnHome={() => {
          setManaging(false);
          run(() => chooseOverviewWatchlistAction(watchlist.id), 'ตั้งเป็นรายการบนหน้าภาพรวมแล้ว');
        }}
        onDelete={() => {
          setManaging(false);
          run(() => deleteWatchlistAction(watchlist.id), 'ลบรายการแล้ว', () => startSwitch(() => router.replace('/watchlist')));
        }}
        onClose={() => setManaging(false)}
      />
    </div>
  );
}
