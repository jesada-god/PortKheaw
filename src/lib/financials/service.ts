import 'server-only';
import { unstable_cache } from 'next/cache';
import { loadShareSplits } from '@/src/lib/market-data/providers/yahoo/splits';
import { parseCompanyFacts } from './companyfacts';
import { secJson, SecNotFoundError } from './sec-client';
import type { CompanyFinancials, FinancialsResult, StockSplit } from './types';

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const FACTS_URL = 'https://data.sec.gov/api/xbrl/companyfacts';
const STATEMENTS_TTL_SECONDS = 6 * 60 * 60;
const TICKERS_TTL_SECONDS = 24 * 60 * 60;
/** How long an answer that could not be fully checked is reused, in this process. */
const PARTIAL_TTL_MS = 5 * 60_000;

type Cached = <T>(key: string[], ttlSeconds: number, load: () => Promise<T>) => Promise<T>;

/** One entry per company for ALL readers. A throw is never stored. */
const sharedCache: Cached = (key, ttlSeconds, load) => unstable_cache(load, key, { revalidate: ttlSeconds })();

/** `BRK.B`, `BRK/B` and `BRK-B` are one share class; the regulator writes a dash. */
export const tickerKey = (symbol: string) => symbol.trim().toUpperCase().replace(/[./]/g, '-');

export function readTickerMap(payload: unknown): Record<string, string> {
  const rows = payload && typeof payload === 'object' ? Object.values(payload) : [];
  const map: Record<string, string> = {};
  for (const row of rows as Array<{ ticker?: unknown; cik_str?: unknown }>) {
    if (typeof row?.ticker !== 'string' || typeof row.cik_str !== 'number') continue;
    map[tickerKey(row.ticker)] ??= String(row.cik_str);
  }
  if (Object.keys(map).length === 0) throw new Error('SEC ticker list is empty');
  return map;
}

class PartialAnswer extends Error {}

export function createFinancialsLoader({
  json = secJson,
  splits = loadShareSplits,
  cached = sharedCache,
  now = Date.now,
}: {
  json?: (url: string) => Promise<unknown>;
  splits?: (symbol: string) => Promise<StockSplit[]>;
  cached?: Cached;
  now?: () => number;
} = {}) {
  const inflight = new Map<string, Promise<FinancialsResult>>();
  const partial = new Map<string, { until: number; result: FinancialsResult }>();

  async function load(symbol: string): Promise<FinancialsResult> {
    const ticker = tickerKey(symbol);
    const tickers = await cached(['sec-ticker-map-v1'], TICKERS_TTL_SECONDS, async () => readTickerMap(await json(TICKERS_URL)));
    const cik = Object.hasOwn(tickers, ticker) ? tickers[ticker] : null;
    if (!cik) return { status: 'unavailable', reason: 'not-listed' };

    let unchecked: FinancialsResult | null = null;
    try {
      return await cached(['company-financials-v1', ticker, cik], STATEMENTS_TTL_SECONDS, async (): Promise<FinancialsResult> => {
        const [facts, marketSplits] = await Promise.allSettled([
          json(`${FACTS_URL}/CIK${cik.padStart(10, '0')}.json`),
          splits(ticker),
        ]);
        if (facts.status === 'rejected') {
          if (facts.reason instanceof SecNotFoundError) return { status: 'unavailable', reason: 'no-statements' };
          throw facts.reason;
        }
        const parsed = parseCompanyFacts(facts.value, {
          symbol, cik, marketSplits: marketSplits.status === 'fulfilled' ? marketSplits.value : [],
        });
        if (!parsed) return { status: 'unavailable', reason: 'no-statements' };
        if (marketSplits.status === 'fulfilled') return { status: 'available', data: parsed };
        /*
         * A split newer than the latest filing is only visible in the price
         * history. Without it P/E could be out by the split ratio, so the answer
         * says so, and is not stored for everybody for six hours.
         */
        unchecked = { status: 'available', data: { ...parsed, splitsVerified: false } satisfies CompanyFinancials };
        throw new PartialAnswer('Split history unavailable');
      });
    } catch (error) {
      if (!unchecked) throw error;
      partial.set(ticker, { until: now() + PARTIAL_TTL_MS, result: unchecked });
      return unchecked;
    }
  }

  return function loadCompanyFinancials(symbol: string): Promise<FinancialsResult> {
    const key = tickerKey(symbol);
    const held = partial.get(key);
    if (held && held.until > now()) return Promise.resolve(held.result);
    partial.delete(key);
    const running = inflight.get(key);
    if (running) return running;
    const started = load(symbol).finally(() => inflight.delete(key));
    inflight.set(key, started);
    return started;
  };
}

export const loadCompanyFinancials = createFinancialsLoader();
