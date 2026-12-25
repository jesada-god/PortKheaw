// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ set: vi.fn(), stop: vi.fn(), trade: null as null | ((symbol: string, price: number) => void) }));
vi.mock('./trades', () => ({
  watchTrades: (listener: (symbol: string, price: number) => void) => { mocks.trade = listener; return { set: mocks.set, stop: mocks.stop }; },
}));
import { startPriceFeed, type PriceFeed } from './feed';

const fetchMock = vi.fn();
const apply = vi.fn();
let feed: PriceFeed;
const answer = (price: number, stream: string[], trading = true) =>
  ({ ok: true, json: async () => ({ data: { open: trading, stream, quotes: [{ symbol: 'NVDA', price, prevClose: 100, trading, us: true }] } }) });
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  for (const mock of [fetchMock, apply, mocks.set, mocks.stop]) mock.mockReset();
  mocks.trade = null;
});
afterEach(() => { feed.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const start = () => { feed = startPriceFeed({ symbols: () => ['NVDA'], openMs: 15_000, apply }); };

describe('live price feed', () => {
  it('moves with each trade, and an older answer does not pull the price back', async () => {
    fetchMock.mockResolvedValue(answer(110, ['NVDA']));
    start();
    await settle();
    expect(mocks.set).toHaveBeenLastCalledWith(['NVDA']);
    mocks.trade!('NVDA', 112);
    expect(apply).toHaveBeenLastCalledWith('NVDA', { price: 112, prevClose: 100, trading: true, live: true, us: true });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(apply).toHaveBeenLastCalledWith('NVDA', { price: 112, prevClose: 100, trading: true, live: true, us: true });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(apply).toHaveBeenLastCalledWith('NVDA', { price: 110, prevClose: 100, trading: true, live: false, us: true });
  });

  it('never opens the live connection when the server names nothing to follow', async () => {
    fetchMock.mockResolvedValue(answer(110, []));
    start();
    await settle();
    expect(mocks.trade).toBeNull();
  });

  it('lets go at the close and takes the closing answer', async () => {
    fetchMock.mockResolvedValueOnce(answer(110, ['NVDA'])).mockResolvedValue(answer(111, [], false));
    start();
    await settle();
    mocks.trade!('NVDA', 112);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.set).toHaveBeenLastCalledWith([]);
    expect(apply).toHaveBeenLastCalledWith('NVDA', { price: 111, prevClose: 100, trading: false, live: false, us: true });
  });
});
