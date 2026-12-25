import 'server-only';

import { ZodError } from 'zod';
import { getYahooChartProvider } from '@/src/lib/market-data/candles';
import { canonicalRegularTradingDateAt } from '@/src/lib/market-data/current-session';
import { activeContractSymbol } from '@/src/lib/market-data/previous-close';
import { US_EQUITY_TIMEZONE, exchangeSessionDate } from '@/src/lib/market-data/session';
import { RELOAD_MIN_AGE_MS, SharedRequestCache } from '@/src/lib/shared-request-cache';
import { MarketDataError } from '@/src/lib/market-data/errors';
import {
  buildBoardItem, thinItem, tradingDateOf, unavailableBoardItem, type MarketChart,
} from './board-build';
import { phase2MarketSnapshotEnabled } from '@/src/config/features';
import { buildHeadline } from './headline';
import { BOARD_INSTRUMENTS, type BoardInstrument } from './board-catalog';
import type { BoardItem, MarketBoard } from './board-types';

/**
 * THE MARKET BOARD: ONE LIVE REQUEST PER INSTRUMENT PER MINUTE.
 *
 * The section it replaces asked for a quote, a candle series and an extended
 * print separately for every card. The intraday chart answers all of it, and
 * the year of daily closes behind the longer ranges changes once a day, so it
 * is kept for six hours. Everything is shared by every reader on this server.
 */

const LIVE_POLICY = { freshMs: 60_000, staleMs: 24 * 60 * 60_000, errorMs: 30_000 } as const;
const HISTORY_POLICY = { freshMs: 6 * 60 * 60_000, staleMs: 7 * 24 * 60 * 60_000, errorMs: 5 * 60_000 } as const;
const CONCURRENCY = 6;
/** Enough to draw a card; the detail page keeps every point. */
const CARD_POINTS = 32;

const cache = new SharedRequestCache();

async function history(
  symbol: string, day: string, range: string, interval: '1d' | '60m' = '1d',
): Promise<MarketChart | null> {
  try {
    // Keyed by trading day: yesterday's row is provisional until the day turns.
    return (await cache.resolve(
      `board:daily:${symbol}:${range}:${day}`,
      () => getYahooChartProvider().getMarketChart(symbol, { interval, range }),
      HISTORY_POLICY,
    )).value;
  } catch {
    return null;
  }
}

/**
 * Yahoo now and then answers 200 with a chart that has no price in it. That is
 * asked once more, and if it repeats it is an error, so the cache keeps the last
 * real price instead of replacing it with nothing. A refused or timed-out
 * request is not repeated here.
 */
async function livePrice(providerSymbol: string): Promise<MarketChart> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const chart = await getYahooChartProvider().getMarketChart(providerSymbol, { interval: '5m', range: '1d' });
      if (chart.price !== null && chart.time !== null) return chart;
      throw new MarketDataError('invalid-provider-response', `No price in the chart for ${providerSymbol}`);
    } catch (error) {
      const unusable = error instanceof ZodError
        || (error instanceof MarketDataError && (error.code === 'invalid-provider-response' || error.code === 'not-found'));
      if (!unusable || attempt === 2) throw error;
    }
  }
}

export async function loadBoardItem(
  instrument: BoardInstrument,
  now: Date = new Date(),
  force = false,
): Promise<BoardItem> {
  const { providerSymbol } = instrument;
  const liveKey = `board:live:${providerSymbol}`;
  if (force) cache.expire(liveKey, RELOAD_MIN_AGE_MS);
  let live;
  try {
    live = await cache.resolve(
      liveKey,
      () => livePrice(providerSymbol),
      LIVE_POLICY,
    );
  } catch {
    return unavailableBoardItem(instrument, now);
  }
  const intraday = live.value;
  if (intraday.time === null) return unavailableBoardItem(instrument, now);

  const day = tradingDateOf(intraday.time, instrument, intraday.timeZone);
  const contractSymbol = activeContractSymbol(providerSymbol, intraday.shortName);
  const [daily, contract] = await Promise.all([
    // Two years, so the close from a full year ago is always inside it.
    // A currency's daily row is not its end-of-day price; its last hour is.
    history(providerSymbol, day, '2y', providerSymbol.endsWith('=X') ? '60m' : '1d'),
    contractSymbol ? history(contractSymbol, day, '3mo') : null,
  ]);
  const build = (chart: MarketChart) => buildBoardItem({
    instrument, intraday: chart, daily, contract, now, saved: live.state === 'stale',
  });
  const item = build(intraday);
  const day1 = item.series['1D'];
  // On a holiday the one-day request can come back with no rows at all (VIX on
  // 2026-12-25): the close is known, but there is only one point to draw.
  if (day1 ? day1.points.length > 1 : instrument.clock === 'futures' || instrument.clock === 'always') return item;

  // Five days of rows hold that session's line. They also settle a missing
  // previous close, for a share only when its last print really reached the bell.
  try {
    const week = await cache.resolve(
      `board:week:${providerSymbol}:${day}`,
      () => getYahooChartProvider().getMarketChart(providerSymbol, { interval: '5m', range: '5d' }),
      LIVE_POLICY,
    );
    return build({ ...intraday, rows: week.value.rows });
  } catch {
    return item;
  }
}

export async function loadMarketBoard(now: Date = new Date(), force = false): Promise<MarketBoard> {
  const items: MarketBoard['items'] = {};
  const queue = [...BOARD_INSTRUMENTS];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      items[next.key] = thinItem(await loadBoardItem(next, now, force), CARD_POINTS);
    }
  }));
  return {
    items,
    generatedAt: now.toISOString(),
    exchangeDate: exchangeSessionDate(now.toISOString(), US_EQUITY_TIMEZONE) ?? now.toISOString().slice(0, 10),
    expectedSessionDate: canonicalRegularTradingDateAt(now),
  };
}

/** The board Home shows. The headline is the part `PHASE2_MARKET_SNAPSHOT` gates. */
export async function loadHomeMarketBoard(now: Date = new Date(), force = false): Promise<MarketBoard> {
  const board = await loadMarketBoard(now, force);
  return phase2MarketSnapshotEnabled() ? { ...board, headline: buildHeadline(board) } : board;
}

/** The board's health, in the words the page's service notice already uses. */
export function boardStatuses(
  board: MarketBoard | null,
): Array<{ status: 'live' | 'saved' | 'unavailable' }> {
  if (!board) return [{ status: 'unavailable' }];
  return Object.values(board.items).map((item) => ({ status: item.status === 'ok' ? 'live' : item.status }));
}
