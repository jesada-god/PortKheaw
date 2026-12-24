import 'server-only';
import { z } from 'zod';
import { isoShift } from '@/src/lib/financials/companyfacts';
import type { MonthlyClose } from '../engine';
import type { ValuationHttp } from './http';

const BARS_URL = 'https://data.alpaca.markets/v2/stocks/bars';
const SYMBOLS_PER_REQUEST = 150;
/** The free plan refuses consolidated prices from the last fifteen minutes. */
export const PRICE_DELAY_MS = 16 * 60_000;

const schema = z.object({
  bars: z.record(z.string(), z.array(z.object({ t: z.string(), c: z.number().positive() }))).nullish(),
  next_page_token: z.string().nullish(),
});

/** The accounts write `BRK-B`; the price source writes `BRK.B`. */
const toSource = (symbol: string) => symbol.replace('-', '.');
const fromSource = (symbol: string) => symbol.replace('.', '-');

const monthEnd = (barStart: string) =>
  new Date(Date.UTC(Number(barStart.slice(0, 4)), Number(barStart.slice(5, 7)), 0)).toISOString().slice(0, 10);

interface Options { http: ValuationHttp; keyId: string; secretKey: string; session: string; from: string; now?: number }

async function bars(symbols: readonly string[], timeframe: '1Month' | '1Day', start: string, end: string, options: Options) {
  const found = new Map<string, Array<{ t: string; c: number }>>();
  for (let index = 0; index < symbols.length; index += SYMBOLS_PER_REQUEST) {
    let page: string | null = null;
    do {
      const url = new URL(BARS_URL);
      const query = {
        symbols: symbols.slice(index, index + SYMBOLS_PER_REQUEST).map(toSource).join(','), timeframe, adjustment: 'split', feed: 'sip',
        start, end, limit: '10000', ...(page ? { page_token: page } : {}),
      };
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
      const body: z.infer<typeof schema> = schema.parse(JSON.parse(await options.http.text(url.toString(), {
        'APCA-API-KEY-ID': options.keyId, 'APCA-API-SECRET-KEY': options.secretKey,
      })));
      for (const [symbol, items] of Object.entries(body.bars ?? {})) found.set(fromSource(symbol), [...found.get(fromSource(symbol)) ?? [], ...items]);
      page = body.next_page_token ?? null;
    } while (page);
  }
  return found;
}

/**
 * Month-end closes for many shares, ending with the close of `session`. Adjusted
 * for splits but not for dividends, so that price ÷ earnings per share uses one
 * share count throughout.
 *
 * The session's own close comes from its daily bar: the running month's bar can
 * already hold trades from the day after.
 */
export async function loadMonthlyCloses(symbols: readonly string[], options: Options): Promise<Map<string, MonthlyClose[]>> {
  const { session } = options;
  const latest = new Date((options.now ?? Date.now()) - PRICE_DELAY_MS).toISOString();
  const dayAfter = `${isoShift(session, 1)}T00:00:00.000Z`;
  const [months, days] = await Promise.all([
    bars(symbols, '1Month', options.from, latest, options),
    bars(symbols, '1Day', session, dayAfter < latest ? dayAfter : latest, options),
  ]);
  return new Map([...months].map(([symbol, items]) => {
    const ended = items.map((bar) => ({ date: monthEnd(bar.t), close: bar.c })).filter((item) => item.date < session);
    const day = days.get(symbol)?.find((bar) => bar.t.startsWith(session));
    return [symbol, day ? [...ended, { date: session, close: day.c }] : ended];
  }));
}
