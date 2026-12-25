import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketDataError } from '@/src/lib/market-data/errors';
import type { MarketChart } from './board-build';
import { boardInstrumentByKey } from './board-catalog';

const getMarketChart = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/src/lib/market-data/candles', () => ({ getYahooChartProvider: () => ({ getMarketChart }) }));

const NOW = new Date('2026-12-23T19:35:00.000Z');
const at = (iso: string) => Date.parse(iso) / 1_000;
const chart = (price: number | null): MarketChart => ({
  price, time: price === null ? null : at('2026-12-23T19:30:00Z'), previousClose: 7318.07, shortName: null,
  timeZone: 'America/New_York', dayHigh: price, dayLow: price, yearHigh: price, yearLow: price, regular: null,
  rows: [{ time: at('2026-12-23T14:30:00Z'), close: 7320 }],
});
const daily: MarketChart = { ...chart(7360.26), rows: [{ time: at('2026-12-22T14:30:00Z'), close: 7318.07 }] };
const spx = boardInstrumentByKey('SPX');

/** What Yahoo answers to each successive request for the live price. */
function liveAnswers(...answers: Array<MarketChart | Error>) {
  let asked = 0;
  getMarketChart.mockImplementation(async (_symbol: string, { interval }: { interval: string }) => {
    if (interval !== '5m') return daily;
    const answer = answers[Math.min(asked, answers.length - 1)]!;
    asked += 1;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return () => asked;
}

describe('loadBoardItem', () => {
  let loadBoardItem: typeof import('./board').loadBoardItem;
  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW });
    vi.resetModules();
    ({ loadBoardItem } = await import('./board'));
  });
  afterEach(() => vi.useRealTimers());

  it('asks once more when the answer has no price in it', async () => {
    const asked = liveAnswers(chart(null), chart(7360.26));
    expect(await loadBoardItem(spx, NOW)).toMatchObject({ status: 'ok', price: 7360.26 });
    expect(asked()).toBe(2);
  });

  it('keeps the last real price, with its own time, when later answers are blank', async () => {
    liveAnswers(chart(7360.26), chart(null));
    await loadBoardItem(spx, NOW);
    const later = new Date(NOW.valueOf() + 5 * 60_000);
    vi.setSystemTime(later);
    expect(await loadBoardItem(spx, later)).toMatchObject({
      status: 'saved', price: 7360.26, asOf: '2026-12-23T19:30:00.000Z',
    });
  });

  it('draws the line from the five-day rows when the one-day request has none', async () => {
    const empty = { ...chart(7360.26), rows: [] };
    const asked = liveAnswers(empty, chart(7360.26));
    const item = await loadBoardItem(spx, NOW);
    expect(item.series['1D']!.points.map(([, value]) => value)).toEqual([7320, 7360.26]);
    expect(asked()).toBe(2);
  });

  it('does not repeat a refused request, and shows nothing rather than a guess', async () => {
    const asked = liveAnswers(new MarketDataError('rate-limited', 'slow down'));
    expect(await loadBoardItem(spx, NOW)).toMatchObject({ status: 'unavailable', price: null });
    expect(asked()).toBe(1);
  });
});
