import { BOARD_INSTRUMENTS, type BoardKey } from '@/src/lib/market-overview/board-catalog';
import type { BoardItem, MarketBoard } from '@/src/lib/market-overview/board-types';

/** 23 December 2026, 14:35 New York, as recorded: `[price, previous close]`. */
export const RECORDED: Readonly<Record<BoardKey, readonly [number, number]>> = {
  SPX: [7360.26, 7318.07], NDX: [27771.4, 27528.256], DJI: [50023.96, 49781.23], RUT: [2684.925, 2676.8665],
  VIX: [15.86, 17.35], US10Y: [5.028, 5.011], DXY: [106.35, 106.109],
  GOLD: [3621.4, 3607.3], SILVER: [41.84, 41.345], OIL: [81.05, 84.34], REMX: [48.49, 46.59], BTC: [47052.3, 47983.52],
  ES: [7424.5, 7383.5], NQ: [28043, 27814.5], USDTHB: [34.04, 34.04],
};

export const TEST_NOW = '2026-12-23T19:35:00.000Z';

export function boardItem(key: BoardKey, price: number, previous: number | null): BoardItem {
  const at = Date.parse('2026-12-23T19:30:00.000Z') / 1_000;
  const line = (base: number, baseDate: string) => ({
    basePrice: base, baseDate, change: price - base, changePercent: (price / base - 1) * 100,
    points: [[at - 3_600, base], [at - 1_800, (base + price) / 2], [at, price]] as Array<[number, number]>,
  });
  return {
    key, status: 'ok', price, asOf: '2026-12-23T19:30:00.000Z', priceDate: '2026-12-23',
    delayMinutes: 5, session: key === 'BTC' ? 'always' : 'open',
    dayLow: price * 0.99, dayHigh: price * 1.01, yearLow: price * 0.8, yearHigh: price * 1.2,
    series: {
      '1D': previous === null ? null : line(previous, '2026-12-22'),
      '1W': line(price * 0.95, '2026-12-16'), '1M': line(price * 1.03, '2026-11-23'), '1Y': line(price * 0.9, '2025-12-23'),
    },
  };
}

export function testBoard(patch: Partial<Record<BoardKey, Partial<BoardItem>>> = {}): MarketBoard {
  return {
    items: Object.fromEntries(BOARD_INSTRUMENTS.map(({ key }) => [
      key, { ...boardItem(key, ...RECORDED[key]), ...patch[key] },
    ])),
    generatedAt: TEST_NOW, exchangeDate: '2026-12-23', expectedSessionDate: '2026-12-23',
  };
}
