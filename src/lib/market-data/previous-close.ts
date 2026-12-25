import { usSessionCloseMinute } from './us-market-calendar';
import { isTradingDate, previousTradingDate } from './market-session';

/**
 * WHICH CLOSE IS "THE PREVIOUS CLOSE", AND WHETHER WE ACTUALLY HAVE IT.
 *
 * On 2026-12-22 Yahoo's daily history came back with a null row for every US
 * index, ETF and share. The quote code dropped the null and took "the last row
 * before today", which silently became the 21st — so NVIDIA read −1.72% on a
 * day it was up 3.02%. The number was well formed and wrong.
 *
 * The fix is to know which date the previous close must belong to BEFORE
 * looking for it. A row from any other date is not a substitute. When the row
 * is missing, two other readings can stand in, and they are checked against
 * each other first; when they disagree there is no percentage rather than a
 * guess.
 */

export type CloseCalendar = 'us-equity' | 'weekday' | 'every-day' | 'unknown';

/** Direct figures and daily rows are both official closes: only rounding may differ. */
export const OFFICIAL_CLOSE_TOLERANCE = 0.001;
/** An intraday bar is not the official close, so it is only a sanity check. */
export const LAST_BAR_TOLERANCE = 0.02;
/** A last bar this many minutes before the bell still stands for the close. */
const LAST_BAR_WINDOW_MINUTES = 15;

export interface DatedClose {
  date: string;
  /** Null when the provider sent the row with no usable close. */
  close: number | null;
}

export type PreviousCloseSource =
  | 'daily-close'
  | 'provider-previous-close'
  | 'last-regular-bar';

export type PreviousCloseResolution =
  | { status: 'ok'; value: number; date: string | null; source: PreviousCloseSource }
  | { status: 'missing' | 'conflict'; value: null; date: string | null; source: null };

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The calendar an instrument's daily rows follow.
 *
 * Futures and the dollar index are quoted in New York time but keep trading on
 * days the stock market is shut, so the exchange timezone alone cannot decide.
 */
export function closeCalendarFor(providerSymbol: string, timeZone: string | null | undefined): CloseCalendar {
  const symbol = providerSymbol.trim().toUpperCase();
  if (/-(USD|USDT|EUR)$/.test(symbol) && (timeZone ?? 'UTC') === 'UTC') return 'every-day';
  if (symbol.endsWith('=F') || symbol.endsWith('=X') || symbol === 'DX-Y.NYB') return 'weekday';
  if (timeZone === 'America/New_York' || timeZone === 'America/Chicago') return 'us-equity';
  return 'unknown';
}

/** The date the previous close must carry, or null when no calendar can say. */
export function expectedPreviousDate(calendar: CloseCalendar, comparisonDate: string): string | null {
  if (!Number.isFinite(Date.parse(`${comparisonDate}T00:00:00Z`))) return null;
  if (calendar === 'every-day') return shiftDate(comparisonDate, -1);
  if (calendar === 'us-equity') return previousTradingDate(comparisonDate);
  if (calendar === 'weekday') {
    let candidate = shiftDate(comparisonDate, -1);
    while ([0, 6].includes(new Date(`${candidate}T00:00:00Z`).getUTCDay())) candidate = shiftDate(candidate, -1);
    return candidate;
  }
  return null;
}

/**
 * The close from daily rows alone, or null when it needs a second opinion.
 *
 * `unknown` calendars (a foreign listing) have no expected date, so the newest
 * earlier row is accepted unless a NEWER row exists that arrived empty.
 */
export function dailyPreviousClose(
  rows: readonly DatedClose[],
  comparisonDate: string,
  calendar: CloseCalendar,
): DatedClose & { close: number } | null {
  const earlier = rows.filter((row) => row.date < comparisonDate);
  const expected = expectedPreviousDate(calendar, comparisonDate);
  const candidate = expected === null
    ? earlier.at(-1)
    : earlier.filter((row) => row.date === expected && positive(row.close)).at(-1);
  return candidate && positive(candidate.close) ? { date: candidate.date, close: candidate.close } : null;
}

function positive(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function closesAgree(left: number, right: number, tolerance: number): boolean {
  return Math.abs(left - right) / right <= tolerance;
}

/**
 * Whether the provider's "previous close" is the close of the price itself.
 *
 * On a market holiday Yahoo rolls the figure forward: on 2026-12-25 gold, VIX
 * and the dollar index all came back with the price of the 24th in both fields.
 * Taken at its word that is either a false 0.00% or a conflict with the real
 * close. A price that truly did not move looks the same, so the figure proves
 * nothing and the close has to come from the dated history.
 */
export function isOwnClose(direct: number | null, price: number | null): boolean {
  return positive(direct) && positive(price) && closesAgree(direct, price, 1e-7);
}

/**
 * Settle on one close from everything available.
 *
 *   direct + daily agree    → direct
 *   direct, no daily        → direct, unless the last bar contradicts it
 *   daily only              → daily
 *   last bar only           → last bar (it ends at the bell or it is not offered)
 *   any two disagree        → conflict, and no number at all
 */
export function resolvePreviousClose(input: {
  expectedDate: string | null;
  daily?: number | null;
  /** The provider's own previous close, already known to be about the right day. */
  direct?: number | null;
  lastBar?: number | null;
}): PreviousCloseResolution {
  const { expectedDate: date } = input;
  const daily = positive(input.daily) ? input.daily : null;
  const direct = positive(input.direct) ? input.direct : null;
  const lastBar = positive(input.lastBar) ? input.lastBar : null;

  if (daily !== null && direct !== null) {
    return closesAgree(direct, daily, OFFICIAL_CLOSE_TOLERANCE)
      ? { status: 'ok', value: direct, date, source: 'provider-previous-close' }
      : { status: 'conflict', value: null, date, source: null };
  }
  const official = direct ?? daily;
  if (official !== null) {
    if (lastBar !== null && !closesAgree(lastBar, official, LAST_BAR_TOLERANCE)) {
      return { status: 'conflict', value: null, date, source: null };
    }
    return {
      status: 'ok', value: official, date,
      source: direct !== null ? 'provider-previous-close' : 'daily-close',
    };
  }
  return lastBar !== null
    ? { status: 'ok', value: lastBar, date, source: 'last-regular-bar' }
    : { status: 'missing', value: null, date, source: null };
}

const NEW_YORK_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/**
 * The last intraday price of a US session, only if it really reaches the bell.
 *
 * Early closes matter: on 24 December the bell is 13:00, and a bar at 12:55 is
 * the close while the same bar on a normal day is lunchtime.
 */
export function lastRegularBarClose(
  bars: readonly { timestamp: number; close: number }[],
  date: string,
): number | null {
  if (!isTradingDate(date)) return null;
  const bell = usSessionCloseMinute(date);
  let best: { minute: number; close: number } | null = null;
  for (const bar of bars) {
    const parts = Object.fromEntries(
      NEW_YORK_PARTS.formatToParts(new Date(bar.timestamp * 1_000)).map((part) => [part.type, part.value]),
    );
    if (`${parts.year}-${parts.month}-${parts.day}` !== date) continue;
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    if (minute > bell || !positive(bar.close)) continue;
    if (!best || minute >= best.minute) best = { minute, close: bar.close };
  }
  return best && best.minute >= bell - LAST_BAR_WINDOW_MINUTES ? best.close : null;
}

const MONTH_CODES: Record<string, string> = {
  jan: 'F', feb: 'G', mar: 'H', apr: 'J', may: 'K', jun: 'M',
  jul: 'N', aug: 'Q', sep: 'U', oct: 'V', nov: 'X', dec: 'Z',
};
const CONTRACT_VENUES: Record<string, string> = { GC: 'CMX', SI: 'CMX', CL: 'NYM', ES: 'CME', NQ: 'CME' };

/**
 * The specific delivery contract behind a continuous future, from Yahoo's own
 * name for it: `SI=F` + "Silver Mar 27" → `SIH27.CMX`.
 *
 * Needed because `SI=F` changes contract without saying so. On 2026-12-23 its
 * daily history still held December's close (40.977) while the live price was
 * March's, whose real close was 41.345. Asking the contract itself settles it.
 */
export function activeContractSymbol(providerSymbol: string, contractName: string | null | undefined): string | null {
  const root = /^([A-Z]{2})=F$/.exec(providerSymbol.trim().toUpperCase())?.[1];
  const month = /\b([A-Z][a-z]{2}) (\d{2})\s*$/.exec(contractName?.trim() ?? '');
  if (!root || !month) return null;
  const code = MONTH_CODES[month[1]!.toLowerCase()];
  const venue = CONTRACT_VENUES[root];
  return code && venue ? `${root}${code}${month[2]}.${venue}` : null;
}
