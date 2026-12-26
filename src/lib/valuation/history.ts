import 'server-only';
import file from './history.json';
import premiums from './premiums.json';
import type { ValuationHistory } from './types';

/**
 * What today's formulas would have said at past quarter ends, from the accounts filed
 * by then. Written by `npm run valuation:backtest -- --write`; never by hand.
 */
interface HistoryFile {
  /** Prices and values are per share as counted on this day. */
  asOf: string;
  dates: string[];
  /** Per date `[price, value, reach]`; reach 0: no band; `null`: no figure. `past`: price a year later below, inside, above. */
  companies: Record<string, { points: Array<[number, number, number] | null>; past: [number, number, number] }>;
}
const FILE = file as unknown as HistoryFile;
export const HISTORY_AS_OF = FILE.asOf;
/** Quarter ends the file does not hold yet are recorded by the daily job. */
export const HISTORY_LAST = FILE.dates.at(-1)!;

const PREMIUMS = premiums as unknown as { dates: string[]; companies: Record<string, Array<number | null>> };
/** The share's gap to what the market paid for figures like its own, at past quarter ends (logs, oldest first). */
export const premiumsOf = (symbol: string): readonly (number | null)[] =>
  Object.hasOwn(PREMIUMS.companies, symbol) ? PREMIUMS.companies[symbol]! : [];

/** `factor`: new shares per old one, from splits since the file was written. */
export function historyOf(symbol: string, factor = 1, recent: ValuationHistory['points'] = []): ValuationHistory | null {
  const company = Object.hasOwn(FILE.companies, symbol) ? FILE.companies[symbol] : undefined;
  if (!company) return null;
  const points = company.points.flatMap((point, index) => {
    if (!point) return [];
    const [price, value, reach] = point;
    return [{ date: FILE.dates[index]!, price: price / factor, ...(reach ? { low: value / reach / factor, high: (value * reach) / factor } : {}) }];
  });
  const [below, inside, above] = company.past;
  return { points: [...points, ...recent.filter((point) => point.date > HISTORY_LAST)], below, inside, above };
}
