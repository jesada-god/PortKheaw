import { marketSession } from './market-session';

const QUIET_MS = 15 * 60_000;
/** Late prints and the settled close still arrive for a while after 20:00 ET. */
const SETTLE_MS = 30 * 60_000;

/**
 * How long a US share price may be reused.
 *
 * Nothing trades overnight, at weekends or on holidays, so asking again every
 * few seconds buys the same number. The longer window ends before pre-market
 * can open. Not for coins or futures, which keep their own hours.
 */
export function usQuoteFreshMs(normalMs: number, now: Date = new Date()): number {
  const closedAt = (offsetMs: number) => marketSession(new Date(now.valueOf() + offsetMs)) === 'CLOSED';
  return closedAt(-SETTLE_MS) && closedAt(0) && closedAt(QUIET_MS) ? Math.max(normalMs, QUIET_MS) : normalMs;
}
