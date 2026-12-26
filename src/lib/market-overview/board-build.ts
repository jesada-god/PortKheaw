import { isCommodityMarketOpen } from '@/src/lib/market-data/commodity-session';
import { isTradingDate, marketSession } from '@/src/lib/market-data/market-session';
import {
  closeCalendarFor,
  closesAgree,
  expectedPreviousDate,
  isOwnClose,
  lastRegularBarClose,
  OFFICIAL_CLOSE_TOLERANCE,
  resolvePreviousClose,
  type DatedClose,
} from '@/src/lib/market-data/previous-close';
import type { BoardInstrument } from './board-catalog';
import type { BoardItem, BoardRange, BoardSeries, BoardSessionState } from './board-types';

/**
 * FROM TWO PROVIDER CHARTS TO ONE CARD. Pure, so every rule here is tested on
 * recorded numbers rather than on whatever the market is doing.
 */

export interface MarketChart {
  price: number | null;
  /** Unix seconds of `price`. */
  time: number | null;
  /** The provider's own previous close. Only intraday requests carry it. */
  previousClose: number | null;
  shortName: string | null;
  timeZone: string;
  dayHigh: number | null;
  dayLow: number | null;
  yearHigh: number | null;
  yearLow: number | null;
  regular: { start: number; end: number } | null;
  rows: Array<{ time: number; close: number | null; high?: number | null; low?: number | null }>;
}

const NEW_YORK = 'America/New_York';
/** Globex opens the next trading day at 18:00 New York. */
const FUTURES_DAY_START_HOUR = 18;
/** Two prints of the SAME close. Neighbouring days are often within 0.1%. */
const SAME_CLOSE = 0.00001;
/** A base close older than this is not "a week ago" any more. */
const MAX_BASE_GAP_DAYS = 10;

const formatters = new Map<string, Intl.DateTimeFormat>();
function localParts(seconds: number, timeZone: string): { date: string; hour: number } {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(seconds * 1_000)).map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function shiftMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, lastDay));
  return first.toISOString().slice(0, 10);
}

/** The trading day an instant belongs to, which for futures starts the evening before. */
export function tradingDateOf(seconds: number, instrument: BoardInstrument, timeZone: string): string {
  const { date, hour } = localParts(seconds, timeZone);
  if (instrument.clock !== 'futures' || hour < FUTURES_DAY_START_HOUR) return date;
  let next = shiftDays(date, 1);
  while ([0, 6].includes(weekdayOf(next))) next = shiftDays(next, 1);
  return next;
}

export function sessionStateAt(
  instrument: BoardInstrument,
  now: Date,
  regular: MarketChart['regular'],
): BoardSessionState {
  const seconds = now.valueOf() / 1_000;
  const newYork = localParts(seconds, NEW_YORK);
  const inPeriod = regular !== null && seconds >= regular.start && seconds < regular.end;
  switch (instrument.clock) {
    case 'always': return 'always';
    case 'futures': return isCommodityMarketOpen(now) ? 'open' : 'closed';
    case 'us-index': return marketSession(now) === 'OPEN' ? 'open' : 'closed';
    // VIX and the ten-year print on their own hours, but only on trading days.
    case 'us-extended-index': return isTradingDate(newYork.date) && inPeriod ? 'open' : 'closed';
    case 'weekday': {
      const day = weekdayOf(newYork.date);
      const holiday = /-(12-25|01-01)$/.test(newYork.date);
      const shut = holiday || day === 6
        || (day === 0 && newYork.hour < FUTURES_DAY_START_HOUR)
        || (day === 5 && newYork.hour >= 17);
      return shut ? 'closed' : 'open';
    }
  }
}

interface Row extends DatedClose { close: number; time: number; high: number | null; low: number | null }

/** One usable close per trading day, oldest first. */
function dailyRows(chart: MarketChart | null, instrument: BoardInstrument): Row[] {
  const byDate = new Map<string, Row>();
  for (const row of chart?.rows ?? []) {
    if (row.close === null || !(row.close > 0)) continue;
    const date = tradingDateOf(row.time, instrument, chart!.timeZone);
    byDate.set(date, { date, close: row.close, time: row.time, high: row.high ?? null, low: row.low ?? null });
  }
  return [...byDate.values()].sort((left, right) => (left.date < right.date ? -1 : 1));
}

/**
 * The low and high of the price's own day.
 *
 * On a day without trading the provider resets both to the last price (VIX read
 * 14.82 to 14.82 on 2026-12-25, after a day of 14.69 to 15.69). That day's daily
 * row still has the real ones; without it the range is unknown, not zero wide.
 */
function dayRange(intraday: MarketChart, rows: readonly Row[], priceDate: string) {
  if (intraday.dayLow === null || intraday.dayHigh === null || intraday.dayLow < intraday.dayHigh) {
    return { low: intraday.dayLow, high: intraday.dayHigh };
  }
  const row = rows.find(({ date }) => date === priceDate);
  return row && row.low !== null && row.high !== null && row.low < row.high
    ? { low: row.low, high: row.high }
    : { low: null, high: null };
}

function seriesFrom(basePrice: number, baseDate: string, points: Array<[number, number]>): BoardSeries {
  const last = points.at(-1)![1];
  const change = last - basePrice;
  return { basePrice, baseDate, change, changePercent: change / basePrice * 100, points };
}

/**
 * The close today is measured against, and the day it belongs to.
 *
 * For a future, `rows` is the active delivery contract's own history, so a
 * provider figure that matches one of its recent closes is proven right even
 * when it belongs to a different day than the calendar suggests.
 */
function previousClose(
  chart: MarketChart, history: { own: readonly Row[]; any: readonly Row[] }, priceDate: string, providerSymbol: string,
): { value: number; date: string } | null {
  const calendar = closeCalendarFor(providerSymbol, chart.timeZone);
  const expectedDate = expectedPreviousDate(calendar, priceDate);
  if (!expectedDate) return null;
  // With no figure from the provider to check against, a future's close may only
  // come from its own contract, never from the continuous history.
  const rolled = isOwnClose(chart.previousClose, chart.price);
  const direct = rolled ? null : chart.previousClose;
  const rows = history.own.length || rolled ? history.own : history.any;
  const earlier = rows.filter((row) => row.date < priceDate);
  const daily = earlier.find((row) => row.date === expectedDate)?.close ?? null;
  const lastBar = calendar === 'us-equity'
    ? lastRegularBarClose(chart.rows.flatMap((row) => row.close === null
      ? [] : [{ timestamp: row.time, close: row.close }]), expectedDate)
    : null;
  if (providerSymbol.endsWith('=X')) return currencyClose(chart, expectedDate, direct);
  const settled = resolvePreviousClose({ expectedDate, daily, direct, lastBar });
  const matching = direct === null ? undefined : earlier.slice(-3).reverse()
    .find((row) => closesAgree(direct, row.close, SAME_CLOSE));
  if (settled.status === 'ok') {
    // A holiday the weekday rule does not know: the figure is an earlier day's.
    const date = daily === null && matching ? matching.date : expectedDate;
    // The daily close is what the stock page shows, so both pages say one number.
    return { value: daily ?? settled.value, date };
  }
  if (settled.status === 'conflict' && providerSymbol.endsWith('=F') && matching) {
    return { value: direct!, date: matching.date };
  }
  return null;
}

/**
 * A currency has no closing bell, and Yahoo's daily row for one is a snapshot
 * from some moment of the day (34.15 on a day that ended at 34.04). Its previous
 * close is accepted only when the last print of that day says the same.
 */
function currencyClose(
  chart: MarketChart, expectedDate: string, direct: number | null,
): { value: number; date: string } | null {
  const last = chart.rows.findLast((row) => row.close !== null
    && localParts(row.time, chart.timeZone).date === expectedDate)?.close ?? null;
  if (last === null || (direct !== null && !closesAgree(direct, last, OFFICIAL_CLOSE_TOLERANCE))) return null;
  return { value: direct ?? last, date: expectedDate };
}

export function unavailableBoardItem(instrument: BoardInstrument, now: Date): BoardItem {
  return {
    key: instrument.key, status: 'unavailable', price: null, asOf: null, priceDate: null,
    delayMinutes: null, session: sessionStateAt(instrument, now, null),
    dayLow: null, dayHigh: null, yearLow: null, yearHigh: null,
    series: { '1D': null, '1W': null, '1M': null, '1Y': null },
  };
}

export function buildBoardItem(input: {
  instrument: BoardInstrument;
  intraday: MarketChart | null;
  daily: MarketChart | null;
  /** Futures only: the history of the delivery month being priced. */
  contract?: MarketChart | null;
  now: Date;
  saved?: boolean;
}): BoardItem {
  const { instrument, intraday, now } = input;
  if (!intraday || intraday.price === null || intraday.time === null) return unavailableBoardItem(instrument, now);
  const { price, time } = intraday;
  const priceDate = tradingDateOf(time, instrument, intraday.timeZone);
  const isFuture = instrument.clock === 'futures';

  const continuous = dailyRows(input.daily, instrument);
  // Without the contract's own history a future's older closes may belong to a
  // different delivery month, so the short ranges are not drawn from them.
  const recent = isFuture ? dailyRows(input.contract ?? null, instrument) : continuous;
  const previous = previousClose(intraday, { own: recent, any: continuous }, priceDate, instrument.providerSymbol);

  const withPrice = (rows: Array<[number, number]>): Array<[number, number]> => {
    const before = rows.filter(([at]) => at < time);
    return [...before, [time, price]];
  };

  const day = previous && seriesFrom(previous.value, previous.date, withPrice(
    intraday.rows.flatMap((row): Array<[number, number]> => {
      if (row.close === null) return [];
      const date = tradingDateOf(row.time, instrument, intraday.timeZone);
      return date > previous.date && date <= priceDate ? [[row.time, row.close]] : [];
    }),
  ));

  const since = (rows: readonly Row[], target: string): BoardSeries | null => {
    const history = rows.filter((row) => row.date < priceDate);
    // The day the provider dropped still belongs on the longer lines.
    if (previous && history.length && !history.some((row) => row.date === previous.date)) {
      const at = history.findLastIndex((row) => row.date < previous.date);
      const step = Date.parse(`${previous.date}T00:00:00Z`) - Date.parse(`${history[at]?.date ?? previous.date}T00:00:00Z`);
      if (at >= 0) {
        history.splice(at + 1, 0, {
          date: previous.date, close: previous.value, time: history[at]!.time + step / 1_000, high: null, low: null,
        });
      }
    }
    const baseIndex = history.findLastIndex((row) => row.date <= target);
    const base = history[baseIndex];
    if (!base || shiftDays(base.date, MAX_BASE_GAP_DAYS) < target) return null;
    return seriesFrom(base.close, base.date, withPrice(
      history.slice(baseIndex).map((row): [number, number] => [row.time, row.close]),
    ));
  };

  const session = sessionStateAt(instrument, now, intraday.regular);
  const range = dayRange(intraday, recent, priceDate);
  const minutes = Math.floor((now.valueOf() / 1_000 - time) / 60);
  const low = (value: number | null) => (value === null ? null : Math.min(value, price));
  const high = (value: number | null) => (value === null ? null : Math.max(value, price));
  return {
    key: instrument.key,
    status: input.saved ? 'saved' : 'ok',
    price,
    asOf: new Date(time * 1_000).toISOString(),
    priceDate,
    // Past an hour it is not a delay, it is an old price, and its time says so.
    delayMinutes: session !== 'closed' && minutes >= 0 && minutes <= 60 ? minutes : null,
    session,
    dayLow: low(range.low),
    dayHigh: high(range.high),
    yearLow: low(intraday.yearLow),
    yearHigh: high(intraday.yearHigh),
    series: {
      '1D': day,
      '1W': since(recent, shiftDays(priceDate, -7)),
      '1M': since(recent, shiftMonths(priceDate, -1)),
      '1Y': since(continuous, shiftMonths(priceDate, -12)),
    } satisfies Record<BoardRange, BoardSeries | null>,
  };
}

/** Fewer points for a thumbnail, always keeping the first and the current one. */
export function thinPoints(points: BoardSeries['points'], limit: number): BoardSeries['points'] {
  if (points.length <= limit) return points;
  const step = (points.length - 1) / (limit - 1);
  return Array.from({ length: limit }, (_, index) => points[Math.round(index * step)]!);
}

export function thinItem(item: BoardItem, limit: number): BoardItem {
  const series = Object.fromEntries(Object.entries(item.series).map(([range, value]) => [
    range, value && { ...value, points: thinPoints(value.points, limit) },
  ])) as BoardItem['series'];
  return { ...item, series };
}
