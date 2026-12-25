// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedPrice } from '@/src/lib/live-prices/feed';
import type { MarketSession } from '@/src/lib/market-data/market-session';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), apply: null as null | ((symbol: string, price: unknown) => void) }));
const router = vi.hoisted(() => ({ refresh: mocks.refresh }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/src/lib/live-prices/feed', () => ({
  startPriceFeed: ({ apply }: { apply: (symbol: string, price: unknown) => void }) => { mocks.apply = apply; return { sync() {}, stop() {} }; },
}));
import { useLiveValuation } from './useLiveValuation';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root; let seen: ReturnType<typeof useLiveValuation>; let draws = 0;
const SYMBOLS = ['AAPL', 'BTC-USD'];
function Page({ rendered }: { rendered: MarketSession }) {
  const value = useLiveValuation(SYMBOLS, rendered);
  useEffect(() => { seen = value; draws += 1; });
  return null;
}
const render = (rendered: MarketSession) => act(() => root.render(<Page rendered={rendered} />));
const move = (symbol: string, price: Partial<FeedPrice> = {}) => act(() => {
  mocks.apply!(symbol, { price: 110, prevClose: 100, trading: true, live: true, us: symbol === 'AAPL', ...price });
  vi.advanceTimersByTime(250);
});

beforeEach(() => { vi.useFakeTimers(); mocks.refresh.mockReset(); root = createRoot(document.createElement('div')); });
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); });

describe('useLiveValuation', () => {
  it('moves while open, then keeps the last price and says closed', () => {
    render('OPEN');
    move('AAPL');
    expect(seen.prices.get('AAPL')).toMatchObject({ price: 110, changePercent: 10 });
    expect(seen.session).toBe('OPEN');
    move('AAPL', { price: 111, trading: false, live: false });
    expect(seen.prices.get('AAPL')!.price).toBe(111);
    expect(seen.prices.get('AAPL')!.asOf).not.toBeNull();
    expect(seen.session).toBe('AFTER_HOURS');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('renders the page again once at the open instead of mixing two days', () => {
    render('PRE_MARKET');
    move('AAPL'); move('AAPL', { price: 112 });
    expect(seen.prices.size).toBe(0);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    render('OPEN');
    expect(seen.prices.get('AAPL')!.price).toBe(112);
  });

  it('lets a coin move while the stock market is shut', () => {
    render('CLOSED');
    move('BTC-USD');
    expect(seen.prices.has('BTC-USD')).toBe(true);
    expect(seen.session).toBe('CLOSED');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('draws a whole list of trades once', () => {
    render('OPEN');
    const before = draws;
    act(() => {
      for (let i = 1; i <= 20; i += 1) mocks.apply!('AAPL', { price: 100 + i, prevClose: 100, trading: true, live: true, us: true });
      vi.advanceTimersByTime(250);
    });
    expect(draws).toBe(before + 1);
    expect(seen.prices.get('AAPL')!.price).toBe(120);
  });
});
