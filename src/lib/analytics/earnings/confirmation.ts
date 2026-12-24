import 'server-only';

import { YahooProfileProvider } from '@/src/lib/market-data/providers/yahoo/profile';
import { SharedRequestCache } from '@/src/lib/shared-request-cache';

/**
 * Whether the company has actually set its next report date.
 *
 * The calendar this product dates earnings from publishes a day and never says
 * whether that day is announced or projected. This asks a second calendar that
 * does. It is separate from `loadEarningsSchedule` on purpose: that result also
 * drives options scoring and alerts, which must not change because a label did.
 */
export interface EarningsDateNotice {
  /** Exchange-local (America/New_York) date, `YYYY-MM-DD`. */
  date: string;
  /** `null` when the calendar did not say. */
  isEstimate: boolean | null;
}

const CACHE_POLICY = {
  freshMs: 12 * 60 * 60_000,
  // Never served stale: a confirmation that cannot be re-checked is not one.
  staleMs: 12 * 60 * 60_000,
  errorMs: 10 * 60_000,
} as const;

/** The page must not wait on a label. */
const WAIT_MS = 2_500;

const sharedCache = new SharedRequestCache();

/** `null` for "no answer", which every caller must read as unconfirmed. */
export async function loadEarningsDateNotice(
  rawSymbol: string,
  options: {
    source?: { getEarningsDate(symbol: string): Promise<EarningsDateNotice | null> };
    cache?: SharedRequestCache;
    waitMs?: number;
  } = {},
): Promise<EarningsDateNotice | null> {
  const symbol = rawSymbol.trim().toUpperCase();
  const source = options.source ?? new YahooProfileProvider();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), options.waitMs ?? WAIT_MS);
  });
  try {
    return await Promise.race([
      (options.cache ?? sharedCache)
        .resolve(`earnings-notice:${symbol}`, () => source.getEarningsDate(symbol), CACHE_POLICY)
        .then((resolution) => resolution.value, () => null),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Confirmed only when both calendars name the same day and one says it is final. */
export function isEarningsDateConfirmed(
  reportDate: string | null | undefined,
  notice: EarningsDateNotice | null,
): boolean {
  return Boolean(reportDate) && notice?.date === reportDate && notice?.isEstimate === false;
}
