import { beforeEach, describe, expect, it, vi } from 'vitest';

const signal = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('./what-changed-service', () => ({ loadWhatChanged: vi.fn() }));
vi.mock('@/src/lib/instruments/presentation', () => ({
  getInstrumentPresentationMetadata: vi.fn(async (symbols: string[]) => new Map(symbols.map((symbol) => [symbol, { symbol, companyName: symbol, logoUrl: null }]))),
}));
vi.mock('@/src/lib/overview/service', () => ({
  loadOverviewPrice: vi.fn(async () => ({ display: { price: 100, change: 1, changePercent: 1, currency: 'USD' }, volume: 5 })),
  mapWithConcurrency: (values: unknown[], _limit: number, mapper: (value: unknown) => unknown) => Promise.all(values.map(mapper)),
}));
vi.mock('@/src/lib/upcoming/service', () => ({ loadUpcomingEarnings: vi.fn(async () => []), upcomingEarningsSymbols: vi.fn(() => []) }));
vi.mock('@/src/lib/market-data/daily-snapshot', () => ({ loadDailySnapshots: vi.fn(async () => new Map()) }));
vi.mock('@/src/lib/analytics/market-signal/entitled-service', () => ({ loadEntitledMarketSignal: signal.load }));

const { loadWatchlistPage } = await import('./service');

const page = (tier: 'basic' | 'elite') => loadWatchlistPage({
  client: {} as never,
  watchlist: { id: 'l', name: 'หลัก', createdAt: '', items: [{ id: '1', symbol: 'AAPL', createdAt: '2026-01-01', pinned: false }] },
  tier,
  now: new Date('2026-12-23T16:00:00Z'),
});

beforeEach(() => { signal.load.mockReset(); });

describe('loadWatchlistPage', () => {
  it('hands over the prices while the signal is still running', async () => {
    let finish = (_: null) => {};
    signal.load.mockReturnValue(new Promise<null>((resolve) => { finish = resolve; }));
    const view = await page('elite');
    expect(view.rows[0]).toMatchObject({ symbol: 'AAPL', price: 100 });
    expect(view.showsTrend).toBe(true);
    finish(null);
    expect(Object.keys(await view.signals)).toEqual(['AAPL']);
  });

  it('sends nothing about a trend the plan does not cover', async () => {
    signal.load.mockResolvedValue(null);
    const view = await page('basic');
    expect(view.showsTrend).toBe(false);
    expect(await view.signals).toEqual({});
  });

  it('keeps the page when a signal fails', async () => {
    signal.load.mockRejectedValue(new Error('down'));
    const view = await page('elite');
    expect((await view.signals).AAPL!.trend.level).toBe('unknown');
    expect(await view.whatChanged).toBeNull();
  });
});
