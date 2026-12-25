/**
 * Backtest of the fair-value model on the data `valuation:dataset` downloaded.
 *
 *   npm run valuation:backtest            # report only
 *   npm run valuation:backtest -- --write # also update calibration.json
 *
 * Every past day is valued with accounts filed BEFORE it, prices up to it and the
 * bond yield of it. The year-later price is attached afterwards, for scoring.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { calibrate, type Observation } from '@/src/lib/valuation/backtest';
import { MODEL_VERSION } from '@/src/lib/valuation/config';
import { peerPoint, valueCompany, yearlySwing, type CompanyInput, type MonthlyClose, type PeerPoint } from '@/src/lib/valuation/engine';
import { earningsPoint, knownBefore, readCompanyFacts, type EarningsPoint, type Fundamentals } from '@/src/lib/valuation/facts';
import { profileOf, RECIPES } from '@/src/lib/valuation/recipes';
import { parseTreasuryYields, yieldOn } from '@/src/lib/valuation/sources/treasury';

const DATA = '.qa/valuation/data';
const PERIODS = { tuneTo: '2019-12-31', testFrom: '2020-12-31' };
const FIRST = '2013-03-31';
const SHARDS = 6;
const NO_TUNING = { useTuned: false, errors: {} };
// The month still running has no month-end price yet.
const today = new Date().toISOString().slice(0, 10);
const readJson = <T,>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;
const universe = readJson<Array<[string, string, string, string]>>('src/lib/valuation/universe.json').map(([symbol, cik, sic]) => ({ symbol, cik, sic }));
type Prepared = { symbol: string; cik: string; sic: string; timeline: Fundamentals[]; earnings: EarningsPoint[]; closes: MonthlyClose[] };

const shard = process.argv.find((arg) => arg.startsWith('--shard='));
if (shard) {
  const index = Number(shard.split('=')[1]);
  const prepared = universe.filter((_, at) => at % SHARDS === index).flatMap((company): Prepared[] => {
    const factsPath = `${DATA}/facts/${company.cik}.json`;
    const pricesPath = `${DATA}/prices/${company.symbol}.json`;
    if (!existsSync(factsPath) || !existsSync(pricesPath)) return [];
    const prices = readJson<{ closes: MonthlyClose[]; splits: Array<{ date: string; ratio: number }> }>(pricesPath);
    const read = readCompanyFacts(readJson(factsPath), prices.splits);
    return read.status === 'ok' ? [{ ...company, timeline: read.timeline, earnings: read.timeline.map(earningsPoint), closes: prices.closes.filter((item) => item.date <= today) }] : [];
  });
  writeFileSync(`${DATA}/prepared-${index}.json`, JSON.stringify(prepared));
  process.exit(0);
}

await Promise.all(Array.from({ length: SHARDS }, (_, index) => new Promise<void>((resolve, reject) => {
  spawn(process.execPath, [...process.execArgv, process.argv[1]!, `--shard=${index}`], { stdio: 'inherit' })
    .on('exit', (code) => code === 0 ? resolve() : reject(new Error(`shard ${index} exited ${code}`)));
})));
const companies = Array.from({ length: SHARDS }, (_, index) => readJson<Prepared[]>(`${DATA}/prepared-${index}.json`)).flat();
const market = readJson<{ closes: MonthlyClose[] }>(`${DATA}/prices/SPY.json`).closes.filter((item) => item.date <= today);
const yields = parseTreasuryYields(readFileSync(`${DATA}/dgs10.csv`, 'utf8'));

const bySymbol = new Map(companies.map((company) => [company.symbol, company]));
const days = market.map((item) => item.date).filter((date) => date >= FIRST && /-(?:03-31|06-30|09-30|12-31)$/.test(date));
const observations: Observation[] = [];
const refusals: Record<string, number> = {};
for (const date of days) {
  const riskFree = yieldOn(yields, date);
  const later = `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
  if (riskFree === null) continue;
  const inputs = companies.flatMap((company): CompanyInput[] => {
    const fundamentals = knownBefore(company.timeline, date);
    const price = company.closes.find((item) => item.date === date)?.close;
    return fundamentals && price ? [{
      symbol: company.symbol, cik: company.cik, sic: company.sic, profile: profileOf(company.symbol), fundamentals, price, date,
      earnings: company.earnings.filter((item) => item.filedAt < date), closes: company.closes.filter((item) => item.date <= date),
    }] : [];
  });
  const peers: PeerPoint[] = inputs.map(peerPoint);
  const known = market.filter((item) => item.date <= date);
  for (const input of inputs) {
    const future = bySymbol.get(input.symbol)!.closes.find((item) => item.date === later)?.close;
    if (!future) continue;
    const result = valueCompany(input, { peers, market: known, riskFree, calibration: NO_TUNING, recipes: RECIPES });
    if (result.status === 'unavailable') refusals[result.reason] = (refusals[result.reason] ?? 0) + 1;
    const category = result.status === 'available' ? result.assumptions.category : result.category;
    if (category && result.methods.length) observations.push({ symbol: input.symbol, date, category, profile: result.status === 'available' ? result.assumptions.profile : undefined, price: input.price, future, swing: yearlySwing(input.closes, date), methods: result.methods.map(({ id, value }) => ({ id, value })), rough: result.status === 'available' ? result.rough : [] });
  }
}
const report = calibrate(observations, PERIODS);
const summary = {
  ...report, companies: companies.length, observations: observations.length, refusals,
  firstDay: observations[0]?.date, lastDay: observations.at(-1)?.date,
};
writeFileSync('.qa/valuation/report.json', JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 1));
if (process.argv.includes('--write')) {
  const { useTuned, errors, periods, band } = report;
  writeFileSync('src/lib/valuation/calibration.json', `${JSON.stringify({ modelVersion: MODEL_VERSION, periods, useTuned, band, errors }, null, 2)}\n`);
}
