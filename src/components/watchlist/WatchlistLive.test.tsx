// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedPrice } from '@/src/lib/live-prices/feed';

const feed = vi.hoisted(() => ({ apply: null as null | ((symbol: string, price: unknown) => void), stop: vi.fn(), sync: vi.fn() }));
vi.mock('@/src/lib/live-prices/feed', () => ({
  startPriceFeed: ({ apply }: { apply: (symbol: string, price: unknown) => void }) => { feed.apply = apply; return { sync: feed.sync, stop: feed.stop }; },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/app/watchlist/actions', () => ({}));
vi.mock('@/src/components/ui/Toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/src/components/instruments/InstrumentLogo', () => ({ InstrumentLogo: () => null }));
import { WatchlistClient } from './WatchlistClient';
import { withLivePrice } from '@/src/lib/watchlist/live';
import type { WatchlistRow } from '@/src/lib/watchlist/rows';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement; let root: Root;
beforeEach(() => { vi.useFakeTimers(); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

const quote = (symbol: string, price: number, changePercent: number) => ({
  quote: { symbol, price, changePercent, change: 1, currency: 'USD' }, freshness: { status: 'cached', asOf: null, maxAgeSeconds: null },
});
const move = (symbol: string, price: Partial<FeedPrice>) => act(() => {
  feed.apply!(symbol, { price: 110, prevClose: 100, trading: true, live: true, us: true, ...price });
  vi.advanceTimersByTime(250);
});

describe('the watchlist while prices move', () => {
  beforeEach(() => act(() => root.render(<WatchlistClient
    watchlist={{ id: 'l', name: 'หลัก', items: [{ id: '1', symbol: 'AAPL', createdAt: '2026-01-02' }, { id: '2', symbol: 'NVDA', createdAt: '2026-01-01' }] } as never}
    initialQuotes={{ AAPL: quote('AAPL', 105, 5), NVDA: quote('NVDA', 101, 1) } as never}
    initialInstruments={{}} renderedAt="2026-12-28T15:00:00Z" />)));

  it('keeps the rendered figures for a closed market', () => {
    move('NVDA', { price: 90, trading: false, live: false });
    expect(container.textContent).toContain('101');
    expect(container.textContent).not.toContain('เรียลไทม์');
  });

  it('shows the new price and move, and does not reorder the rows', () => {
    const order = () => [...container.querySelectorAll('article')].map((row) => /AAPL|NVDA/.exec(row.textContent!)![0]);
    const before = order();
    move('NVDA', { price: 120 });
    expect(container.textContent).toContain('120');
    expect(container.textContent).toContain('20.00%');
    expect(container.textContent).toContain('เรียลไทม์');
    expect(order()).toEqual(before);
    move('NVDA', { price: 121, trading: false, live: false });
    expect(container.textContent).toContain('121');
    expect(container.textContent).toContain('ราคาล่าสุดที่มี');
  });
});

it('gives a trend row words that match a moving price, and a closed one', () => {
  const row = { symbol: 'NVDA', price: 101, day: { change: 1, changePercent: 1 } } as WatchlistRow;
  expect(withLivePrice(row, undefined)).toBe(row);
  const live = { price: 120, prevClose: 100, changePercent: 20, trading: true, live: true, us: true, asOf: null };
  expect(withLivePrice(row, live)).toMatchObject({ price: 120, day: { change: 20, changePercent: 20, source: 'live', copy: { label: 'วันนี้' } } });
  expect(withLivePrice(row, live).day.copy.caption).toContain('ตลาดกำลังซื้อขายอยู่');
  expect(withLivePrice(row, { ...live, trading: false }).day.copy.caption).toContain('ปิดอยู่');
});
