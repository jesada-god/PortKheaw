// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_MS, OPEN_MS, startBubblePriceFeed, type BubblePriceFeed } from './price-feed';

let symbols: string[];
let feed: BubblePriceFeed | null;
const update = vi.fn();
const fetchMock = vi.fn();
const answer = (quotes: unknown[], open = true) => ({ ok: true, json: async () => ({ data: { open, quotes } }) });
const flush = () => vi.advanceTimersByTimeAsync(0);
const setVisible = (state: string) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
};
const start = () => { feed = startBubblePriceFeed({ symbols: () => symbols, update }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset().mockResolvedValue(answer([{ symbol: 'NVDA', price: 110, prevClose: 100 }]));
  update.mockReset();
  symbols = ['NVDA'];
});
afterEach(() => { feed?.stop(); feed = null; setVisible('visible'); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('bubble price feed', () => {
  it('asks at once for every remembered symbol in one request, then on a schedule', async () => {
    symbols = ['NVDA', 'AAPL'];
    start();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/market/quotes?symbols=NVDA%2CAAPL');
    expect(update).toHaveBeenCalledWith('NVDA', { price: 110, prevClose: 100 });
    await vi.advanceTimersByTimeAsync(OPEN_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('blanks a remembered percentage nobody can confirm, but keeps one already confirmed', async () => {
    fetchMock.mockResolvedValueOnce(answer([{ symbol: 'NVDA', price: null, prevClose: null }]));
    start();
    await flush();
    expect(update).toHaveBeenCalledWith('NVDA', { price: undefined, prevClose: undefined, pct: undefined });
    update.mockClear();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await vi.advanceTimersByTimeAsync(OPEN_MS);
    expect(update).not.toHaveBeenCalled();
  });

  it('slows down when every market is closed', async () => {
    fetchMock.mockResolvedValue(answer([], false));
    start();
    await flush();
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is silent with no bubbles or a hidden page, and resumes at once', async () => {
    symbols = [];
    start();
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    expect(fetchMock).not.toHaveBeenCalled();

    symbols = ['NVDA'];
    feed!.sync(symbols);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setVisible('hidden');
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    setVisible('visible');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks again only when a new symbol joins', async () => {
    start();
    await flush();
    feed!.sync(symbols);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    symbols = ['AAPL', 'NVDA'];
    feed!.sync(symbols);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
