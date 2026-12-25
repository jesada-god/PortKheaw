// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_INSTRUMENTS } from '@/src/lib/market-overview/board-catalog';
import { buildHeadline } from '@/src/lib/market-overview/headline';
import type { MarketBoard } from '@/src/lib/market-overview/board-types';
import { boardItem, testBoard } from '@/src/test/market-board';
import { MarketHolidayNotice } from './MarketHolidayNotice';
import { MarketTodayStrip } from './MarketTodaySection';

/* A plain anchor with the navigation swallowed: jsdom cannot follow a link. */
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: {
    href: string; children: React.ReactNode;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest} onClick={(event) => { event.preventDefault(); rest.onClick?.(event); }}>{children}</a>
  ),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(board: MarketBoard | null = testBoard()) {
  act(() => root.render(<MarketTodayStrip board={board} />));
  return container;
}
const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
const CARDS = BOARD_INSTRUMENTS;

describe('the market cards', () => {
  it('opens a page for every market, the indices included', () => {
    render();
    for (const market of CARDS) {
      const card = byId(`market-card-${market.key}`)!;
      expect(card.tagName, market.key).toBe('A');
      expect(card.getAttribute('href'), market.key).toBe(`/stock/${encodeURIComponent(market.symbol)}`);
      expect(card.textContent, market.key).toContain(market.name);
      expect(card.textContent, market.key).toContain(market.summary);
    }
    expect(container.innerHTML).not.toContain('truncate');
  });

  it('colours by the number, green up and red down, VIX included', () => {
    render();
    const vix = byId('market-change-VIX')!;
    expect(vix.textContent).toBe('-8.59%');
    expect(vix.getAttribute('data-move')).toBe('down');
    expect(vix.className).toContain('--negative');
    // The colour says the number fell; the words say what that means.
    expect(byId('market-card-VIX')!.textContent).toContain('ตลาดกังวลน้อยลง');
    expect(byId('market-change-SPX')!.className).toContain('--positive');
  });

  it('draws the line in the colour of the percentage', () => {
    render();
    const stroke = (key: string) => byId(`market-spark-${key}`)!.querySelector('polyline')!.getAttribute('stroke');
    expect(stroke('SPX')).toBe('var(--positive)');
    expect(stroke('OIL')).toBe('var(--negative)');
  });

  it('states a yield as two yields, never as a percent of a percent', () => {
    render();
    expect(byId('market-change-US10Y')!.textContent).toBe('จาก 5.01% เป็น 5.03%');
  });

  it('keeps the price and withholds only the percentage when the close is unknown', () => {
    const base = testBoard().items.SILVER!;
    render(testBoard({ SILVER: { series: { ...base.series, '1D': null } } }));
    expect(byId('market-card-SILVER')!.textContent).toContain('41.84');
    expect(byId('market-change-SILVER')!.textContent).toBe('ยังไม่มีข้อมูล');
    expect(byId('market-spark-SILVER')).toBeNull();
  });

  it('says once that a market has no data', () => {
    render(testBoard({
      OIL: { status: 'unavailable', price: null, asOf: null, series: { '1D': null, '1W': null, '1M': null, '1Y': null } },
    }));
    expect(byId('market-card-OIL')!.textContent!.match(/ยังไม่มีข้อมูล/g)).toHaveLength(1);
  });

  it('tells a shut market from an old price', () => {
    render(testBoard({ SPX: { session: 'closed', delayMinutes: null }, NDX: { status: 'saved' } }));
    expect(byId('market-card-SPX')!.textContent).toContain('ปิดแล้ว');
    expect(byId('market-card-NDX')!.textContent).toContain('ราคาล่าสุดเมื่อ');
  });

  it('says which way the baht went, since the number reads backwards', () => {
    render(testBoard({ USDTHB: boardItem('USDTHB', 34.4, 34.04) }));
    expect(byId('market-card-USDTHB')!.textContent).toContain('บาทอ่อนลง');
  });

  it('explains itself when nothing could be loaded', () => {
    render(null);
    expect(container.textContent).toContain('ยังดึงข้อมูลตลาดไม่ได้ในตอนนี้');
  });

  it('navigates on Space as well as Enter', () => {
    render();
    const card = byId('market-card-BTC') as HTMLElement;
    let clicked = false;
    card.addEventListener('click', () => { clicked = true; });
    act(() => { card.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(clicked).toBe(true);
  });
});

describe('choosing a range', () => {
  const pick = (range: string) => act(() => { (byId(`market-range-${range}`) as HTMLButtonElement).click(); });

  it('moves the number, the line and the note together, and leaves the headline on today', () => {
    const board = testBoard();
    render({ ...board, headline: buildHeadline(board) });
    const headline = byId('market-today-sentence')!.textContent;
    expect(byId('market-range-note')).toBeNull();
    pick('1M');
    expect(byId('market-change-SPX')!.textContent).toBe('-2.91%');
    expect(byId('market-change-SPX')!.getAttribute('data-move')).toBe('down');
    expect(byId('market-spark-SPX')!.querySelector('polyline')!.getAttribute('stroke')).toBe('var(--negative)');
    expect(byId('market-range-note')!.textContent).toContain('1 เดือนก่อน ไม่ใช่ของวันนี้');
    expect(byId('market-today-sentence')!.textContent).toBe(headline);
  });

  it('shows where the price sits in the year only on the one-year range', () => {
    render();
    expect(byId('market-year-SPX')).toBeNull();
    pick('1Y');
    expect(byId('market-year-SPX')!.textContent).toContain('ต่ำสุด 5,888.21');
  });
});

describe('the groups', () => {
  it('sorts every market under what it is about', () => {
    render();
    const keys = (group: string) => [...byId(`market-group-${group}`)!.querySelectorAll('a')]
      .map((card) => card.getAttribute('data-testid')!.replace('market-card-', ''));
    expect(keys('stocks')).toEqual(['SPX', 'NDX', 'DJI', 'RUT']);
    expect(keys('fear')).toEqual(['VIX']);
    expect(keys('rates')).toEqual(['US10Y', 'DXY']);
    expect(keys('goods')).toEqual(['GOLD', 'SILVER', 'OIL', 'REMX', 'BTC']);
    expect(keys('extra')).toEqual(['ES', 'NQ', 'USDTHB']);
  });
});

describe('the headline', () => {
  it('is drawn when the board carries one, and absent when the flag is off', () => {
    const board = testBoard();
    render({ ...board, headline: buildHeadline(board) });
    expect(byId('market-today-sentence')!.textContent).toContain('วันนี้');
    render(board);
    expect(byId('market-today-sentence')).toBeNull();
  });
});

describe('the holiday notice', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('explains a holiday and leaves by itself when the day is over', () => {
    vi.useFakeTimers();
    act(() => root.render(<MarketHolidayNotice now="2026-12-26T04:30:00Z" />));
    expect(byId('market-holiday-notice')!.textContent).toContain('วันคริสต์มาส');
    act(() => { vi.advanceTimersByTime(45 * 60_000); });
    expect(byId('market-holiday-notice')).toBeNull();
  });

  it('takes no room on an ordinary day', () => {
    act(() => root.render(<MarketHolidayNotice now="2026-12-28T15:00:00Z" />));
    expect(container.innerHTML).toBe('');
  });
});
