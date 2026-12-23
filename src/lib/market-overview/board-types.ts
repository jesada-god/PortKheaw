import type { BoardKey } from './board-catalog';

export const BOARD_RANGES = ['1D', '1W', '1M', '1Y'] as const;
export type BoardRange = (typeof BOARD_RANGES)[number];

/**
 * One line and the percentage it shows, from the SAME two prices.
 *
 * `changePercent` is always last point ÷ `basePrice` − 1. Keeping them in one
 * object is what stops a card from printing "up" over a line that falls.
 */
export interface BoardSeries {
  basePrice: number;
  /** The session `basePrice` is the close of. */
  baseDate: string;
  change: number;
  changePercent: number;
  /** `[unix seconds, price]`, oldest first, ending at the current price. */
  points: Array<[number, number]>;
}

export type BoardSessionState = 'open' | 'closed' | 'always';

export interface BoardItem {
  key: BoardKey;
  /** `saved`: the provider did not answer and this is the last good reading. */
  status: 'ok' | 'saved' | 'unavailable';
  price: number | null;
  asOf: string | null;
  /** Exchange-local date of `price`. */
  priceDate: string | null;
  /** Minutes behind while trading. Null when the market is shut or unknown. */
  delayMinutes: number | null;
  session: BoardSessionState;
  dayLow: number | null;
  dayHigh: number | null;
  yearLow: number | null;
  yearHigh: number | null;
  /** Null when that range has no trustworthy starting price. */
  series: Record<BoardRange, BoardSeries | null>;
}

export interface MarketBoard {
  items: Partial<Record<BoardKey, BoardItem>>;
  generatedAt: string;
  /** Today in New York. */
  exchangeDate: string;
  /** The US session the index cards should be showing right now. */
  expectedSessionDate: string | null;
  /** Absent while `PHASE2_MARKET_SNAPSHOT` is off. */
  headline?: MarketHeadline | null;
}

export interface MarketHeadline {
  title: string;
  /** What fear, yields and the dollar add up to. Null when they cannot be read. */
  detail: string | null;
}
