/**
 * Downloads what the fair-value backtest reads, and rebuilds the peer universe.
 *
 *   SEC_USER_AGENT="Company ops@example.com" npm run valuation:dataset
 *
 * Writes src/lib/valuation/universe.json (committed) and .qa/valuation/data
 * (ignored, a few hundred MB). It resumes: a file already there is not fetched
 * again. `--refresh` starts over. Accounts come from SEC EDGAR; month-end prices
 * and split dates come from the app's free chart source, because the production
 * price source needs a key and starts in 2016.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { secJson, SecNotFoundError } from '@/src/lib/financials/sec-client';
import { isShareSplit } from '@/src/lib/market-data/providers/yahoo/splits';
import { VALUATION_TAGS } from '@/src/lib/valuation/facts';

const DATA = '.qa/valuation/data';
const UNIVERSE = 'src/lib/valuation/universe.json';
const CANDIDATES = 1000;
const REVENUE_TAGS = ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'RevenuesNetOfInterestExpense'];
/** 2005: five years of months before the first accounts that carry filing dates. */
const PRICES_FROM = Date.UTC(2005, 0, 1) / 1000;
const refresh = process.argv.includes('--refresh');
for (const folder of ['companies', 'facts', 'prices']) mkdirSync(`${DATA}/${folder}`, { recursive: true });

async function retry<T>(load: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try { return await load(); } catch (error) {
      if (error instanceof SecNotFoundError || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
    }
  }
}
async function saved<T>(path: string, load: () => Promise<T>): Promise<T> {
  if (!refresh && existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as T;
  const value = await retry(load);
  writeFileSync(path, JSON.stringify(value));
  return value;
}
async function pool<T>(items: readonly T[], size: number, work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) await work(items[next++]!); }));
}

interface Company { symbol: string; cik: string; sic: string; name: string }
type Submissions = { name: string; sic: string; tickers: string[]; exchanges: Array<string | null>; category: string };

const year = new Date().getUTCFullYear() - 1;
const sales = new Map<number, number>();
for (const tag of REVENUE_TAGS) for (const period of [year, year - 1]) {
  const frame = await saved(`${DATA}/frame-${tag}-${period}.json`, () => secJson(`https://data.sec.gov/api/xbrl/frames/us-gaap/${tag}/USD/CY${period}.json`)) as { data: Array<{ cik: number; val: number }> };
  for (const row of frame.data) sales.set(row.cik, Math.max(sales.get(row.cik) ?? 0, row.val));
}
const candidates = [...sales].sort((a, b) => b[1] - a[1]).slice(0, CANDIDATES).map(([cik]) => String(cik));
// Property trusts are small by revenue. Those that report upkeep spending are the
// only ones whose P/AFFO can be worked out, so all of them are looked at.
const upkeep = await saved(`${DATA}/frame-upkeep-${year}.json`, () => secJson(`https://data.sec.gov/api/xbrl/frames/us-gaap/PaymentsForCapitalImprovements/USD/CY${year}.json`)) as { data: Array<{ cik: number }> };
const largest = new Set(candidates);
const trusts = upkeep.data.map((row) => String(row.cik)).filter((cik) => !largest.has(cik));
const universe: Company[] = [];
await pool([...candidates, ...trusts], 6, async (cik) => {
  try {
    const item = await saved(`${DATA}/companies/${cik}.json`, async (): Promise<Submissions> => {
      const { name, sic, tickers, exchanges, category } = await secJson(`https://data.sec.gov/submissions/CIK${cik.padStart(10, '0')}.json`) as Submissions;
      return { name, sic, tickers, exchanges, category };
    });
    // The first listed ticker is the ordinary share; notes and preferreds follow it.
    const at = item.exchanges.findIndex((exchange) => exchange === 'NYSE' || exchange === 'Nasdaq');
    const symbol = item.tickers[at];
    if (symbol && (largest.has(cik) || item.sic === '6798') && /^\d{4}$/.test(item.sic) && /^[A-Z]{1,5}(?:-[A-Z])?$/.test(symbol)) universe.push({ symbol, cik, sic: item.sic, name: item.name });
  } catch (error) { console.warn('company', cik, String(error)); }
});
universe.sort((a, b) => a.symbol.localeCompare(b.symbol, 'en'));
writeFileSync(UNIVERSE, `[\n${universe.map((item) => JSON.stringify([item.symbol, item.cik, item.sic, item.name])).join(',\n')}\n]\n`);
console.log('universe', universe.length);

let done = 0;
const failed: string[] = [];
const facts = pool(universe, 6, async ({ cik, symbol }) => {
  try {
    await saved(`${DATA}/facts/${cik}.json`, async () => {
      const body = await secJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik.padStart(10, '0')}.json`) as { entityName: string; facts: Record<string, Record<string, unknown>> };
      const gaap = body.facts['us-gaap'] ?? {};
      return { entityName: body.entityName, facts: { ...(body.facts['ifrs-full'] ? { 'ifrs-full': {} } : {}), 'us-gaap': Object.fromEntries(VALUATION_TAGS.filter((tag) => gaap[tag]).map((tag) => [tag, gaap[tag]])) } };
    });
  } catch (error) { failed.push(`${symbol} facts: ${String(error)}`); }
  if (++done % 100 === 0) console.log('facts', done);
});
const prices = pool([...universe.map((item) => item.symbol), 'SPY'], 3, async (symbol) => {
  try {
    await saved(`${DATA}/prices/${symbol}.json`, async () => {
      const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?period1=${PRICES_FROM}&period2=${Math.floor(Date.now() / 1000)}&interval=1mo&events=split`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!response.ok) throw new Error(`prices ${response.status}`);
      const chart = (await response.json() as { chart: { result: Array<{ meta: { dataGranularity: string }; timestamp: number[]; indicators: { quote: Array<{ close: Array<number | null> }> }; events?: { splits?: Record<string, { date: number; numerator: number; denominator: number }> } }> } }).chart.result[0]!;
      // `range=max` quietly answers with quarters for older companies.
      if (chart.meta.dataGranularity !== '1mo') throw new Error(`prices came as ${chart.meta.dataGranularity}`);
      const closes = new Map<string, number>();
      chart.timestamp.forEach((at, index) => {
        const day = new Date((at + 12 * 3600) * 1000);
        const end = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
        const close = chart.indicators.quote[0]!.close[index];
        if (close && close > 0) closes.set(end, close);
      });
      return {
        closes: [...closes].map(([date, close]) => ({ date, close })),
        splits: Object.values(chart.events?.splits ?? {}).filter((item) => isShareSplit(item.numerator, item.denominator))
          .map((item) => ({ date: new Date(item.date * 1000).toISOString().slice(0, 10), ratio: item.numerator / item.denominator })),
      };
    });
  } catch (error) { failed.push(`${symbol} prices: ${String(error)}`); }
});
await Promise.all([facts, prices]);
const rates = await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10');
if (!rates.ok) throw new Error(`rates ${rates.status}`);
writeFileSync(`${DATA}/dgs10.csv`, await rates.text());
console.log('done; failed', failed.length, failed.slice(0, 20));
