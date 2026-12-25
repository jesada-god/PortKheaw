// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchlistRow } from '@/src/lib/watchlist/rows';
import type { WatchlistActionResult } from '@/src/lib/watchlist/types';

/** Arranging a list by hand: press and hold a row, drag it, let go. */

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));
const setOrder = vi.fn(async (_id: string, _symbols: string[]): Promise<WatchlistActionResult> => ({ ok: true }));
vi.mock('@/app/watchlist/actions', () => ({ setWatchlistOrderAction: setOrder }));
const toasts: { title: string }[] = [];
vi.mock('@/src/components/ui/Toast', () => ({ useToast: () => ({ addToast: (toast: { title: string }) => { toasts.push(toast); } }) }));
let online = true;
vi.mock('@/src/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => online }));
vi.mock('@/src/components/instruments/InstrumentLogo', () => ({ InstrumentLogo: () => null }));

const { WatchlistV2Client } = await import('./WatchlistV2Client');
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HEIGHT = 60;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  toasts.length = 0;
  setOrder.mockClear();
  window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
  // Rows stand under each other, 60px each, in the order they are in the document.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = [...document.querySelectorAll('[data-symbol]')].indexOf(this);
    return { top: 200 + index * HEIGHT, height: HEIGHT } as DOMRect;
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function row(symbol: string, day: number, changePercent: number): WatchlistRow {
  return {
    id: symbol, symbol, createdAt: `2026-01-0${day}T00:00:00.000Z`, watchlistId: 'list-1', pinned: false,
    companyName: symbol, logoUrl: null, price: 100, currency: 'USD',
    day: { change: changePercent, changePercent, sessionDate: null, source: 'live', copy: { label: 'วันนี้', caption: '' } },
    trend: { level: 'unknown', word: '', demoted: false },
    expanded: { support: null, resistance: null, volume: null, earningsDays: null },
  };
}
// Newest first: D C B A.
const ROWS = [row('A', 1, 1), row('B', 2, -1), row('C', 3, 2), row('D', 4, -2)];

async function render(order?: string[]) {
  const never = Promise.resolve({});
  await act(async () => {
    root.render(<WatchlistV2Client
      watchlist={{ id: 'list-1', name: 'หลัก', order }}
      choices={{ multiple: true, lists: [{ id: 'list-1', name: 'หลัก', symbols: ROWS.map((item) => item.symbol) }] }}
      homeListId="list-1" rows={ROWS} showsTrend={false} showsEarnings signals={never} lines={never}
    />);
  });
}
const rowOf = (symbol: string) => container.querySelector<HTMLElement>(`[data-symbol="${symbol}"]`)!;
const shown = () => [...container.querySelectorAll<HTMLElement>('[data-symbol]')].map((item) => item.dataset.symbol).join('');
const sort = () => container.querySelector<HTMLSelectElement>('[data-testid="watchlist-sort"]')!;
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function send(type: string, target: EventTarget, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 50, clientY: y, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  act(() => { target.dispatchEvent(event); });
  return event;
}
/** Where on screen a row is pressed. */
const at = (symbol: string) => 230 + shown().indexOf(symbol) * HEIGHT;
async function drag(symbol: string, distance: number, { hold = 400, end = 'pointerup' } = {}) {
  const start = at(symbol);
  send('pointerdown', rowOf(symbol).querySelector('a')!, start);
  await wait(hold);
  send('pointermove', window, start + distance);
  send(end, window, start + distance);
  await wait(250);
}

describe('arranging a watchlist', () => {
  it('moves the held row, keeps the order and says the list is now in the reader\'s own order', async () => {
    await render();
    expect(shown()).toBe('DCBA');
    expect([...sort().options].map((option) => option.value)).not.toContain('mine');
    await drag('D', 2 * HEIGHT);
    expect(shown()).toBe('CBDA');
    expect(setOrder).toHaveBeenCalledTimes(1);
    expect(setOrder).toHaveBeenCalledWith('list-1', ['C', 'B', 'D', 'A']);
    expect(sort().value).toBe('mine');
    expect(container.querySelector('[data-reordering], [data-lifted]')).toBeNull();
    expect(rowOf('B').style.transform).toBe('');
  });

  it('opens a list the reader arranged in that order', async () => {
    await render(['B', 'D', 'A', 'C']);
    expect(shown()).toBe('BDAC');
    expect(sort().value).toBe('mine');
    await drag('C', -HEIGHT * 3);
    expect(setOrder).toHaveBeenCalledWith('list-1', ['C', 'B', 'D', 'A']);
  });

  it('leaves a scroll, a tap and a hold without a move alone', async () => {
    await render();
    await drag('D', 2 * HEIGHT, { hold: 100 });
    await drag('D', 3);
    await drag('D', 2 * HEIGHT, { end: 'pointercancel' });
    expect(shown()).toBe('DCBA');
    expect(setOrder).not.toHaveBeenCalled();
    expect(sort().value).toBe('newest');
  });

  it('does not open the stock when a held row is let go, and does on the next tap', async () => {
    await render();
    const link = rowOf('D').querySelector('a')!;
    link.addEventListener('click', (event) => event.preventDefault());
    const heard = vi.fn();
    container.addEventListener('click', heard);
    await drag('D', 3);
    send('click', link, 230);
    expect(heard).not.toHaveBeenCalled();
    send('pointerdown', link, 230);
    send('pointerup', window, 230);
    send('click', link, 230);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('keeps the rows a filter hides in their places', async () => {
    await render();
    act(() => container.querySelector<HTMLElement>('[data-testid="watchlist-filter-up"]')!.click());
    expect(shown()).toBe('CA');
    await drag('C', HEIGHT);
    expect(setOrder).toHaveBeenCalledWith('list-1', ['D', 'B', 'A', 'C']);
  });

  it('puts everything back when it was not saved', async () => {
    setOrder.mockResolvedValueOnce({ ok: false, code: 'database', message: 'x' });
    await render();
    await drag('D', 2 * HEIGHT);
    expect(shown()).toBe('DCBA');
    expect(sort().value).toBe('newest');
    expect(toasts.map((toast) => toast.title)).toEqual(['ไม่สำเร็จ']);

    online = false;
    await render();
    await drag('D', 2 * HEIGHT);
    expect(shown()).toBe('DCBA');
    expect(setOrder).toHaveBeenCalledTimes(1);
  });

  it('can be done without dragging, from the stock\'s sheet', async () => {
    await render();
    act(() => container.querySelector<HTMLElement>('[data-testid="watchlist-more-A"]')!.click());
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="watchlist-top-A"]')!.click(); });
    expect(shown()).toBe('ADCB');
    act(() => container.querySelector<HTMLElement>('[data-testid="watchlist-more-A"]')!.click());
    expect(document.querySelector('[data-testid="watchlist-top-A"]')).toBeNull();
  });
});
