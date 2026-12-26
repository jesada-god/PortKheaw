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
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { calibrate, type Observation } from '@/src/lib/valuation/backtest';
import { MODEL_VERSION, VALUATION_CONFIG } from '@/src/lib/valuation/config';
import { peerPoint, valueCompany, yearlySwing, type Calibration, type CompanyInput, type MonthlyClose, type PeerPoint } from '@/src/lib/valuation/engine';
import { earningsPoint, knownBefore, readCompanyFacts, type EarningsPoint, type Fundamentals } from '@/src/lib/valuation/facts';
import { marketValues, rowOf } from '@/src/lib/valuation/relative';
import { profileOf, RECIPES } from '@/src/lib/valuation/recipes';
import { parseTreasuryYields, yieldOn } from '@/src/lib/valuation/sources/treasury';

const DATA = '.qa/valuation/data';
const PERIODS = { tuneTo: '2019-12-31', testFrom: '2020-12-31' };
const FIRST = '2013-03-31';
const SHARDS = 6;
/** Six years of quarters on the card. */
const SHOWN_QUARTERS = 24;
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

const inParallel = (task: string) => Promise.all(Array.from({ length: SHARDS }, (_, index) => new Promise<void>((resolve, reject) => {
  spawn(process.execPath, [...process.execArgv, process.argv[1]!, `--${task}=${index}`], { stdio: 'inherit' })
    .on('exit', (code) => code === 0 ? resolve() : reject(new Error(`${task} ${index} exited ${code}`)));
})));
const historyPart = process.argv.find((arg) => arg.startsWith('--history='));
if (!historyPart) await inParallel('shard');
const companies = Array.from({ length: SHARDS }, (_, index) => readJson<Prepared[]>(`${DATA}/prepared-${index}.json`)).flat();
const market = readJson<{ closes: MonthlyClose[] }>(`${DATA}/prices/SPY.json`).closes.filter((item) => item.date <= today);
const yields = parseTreasuryYields(readFileSync(`${DATA}/dgs10.csv`, 'utf8'));

const bySymbol = new Map(companies.map((company) => [company.symbol, company]));
const days = market.map((item) => item.date).filter((date) => date >= FIRST && /-(?:03-31|06-30|09-30|12-31)$/.test(date));
const known = (date: string) => companies.flatMap((company): CompanyInput[] => {
  const fundamentals = knownBefore(company.timeline, date);
  const price = company.closes.find((item) => item.date === date)?.close;
  return fundamentals && price ? [{
    symbol: company.symbol, cik: company.cik, sic: company.sic, profile: profileOf(company.symbol), fundamentals, price, date,
    earnings: company.earnings.filter((item) => item.filedAt < date), closes: company.closes.filter((item) => item.date <= date),
  }] : [];
});

/** Each share's gap to what the market paid for figures like its own, over the last quarter ends. */
function pastGaps(quarters: readonly string[]) {
  const gaps: Record<string, Record<string, number>> = {};
  for (const date of quarters) {
    const inputs = known(date);
    const paid = marketValues(inputs.flatMap((input) => rowOf(input) ?? []));
    gaps[date] = Object.fromEntries(inputs.flatMap(({ symbol, price }) => paid.has(symbol) ? [[symbol, Number(Math.log(price / paid.get(symbol)!).toFixed(3))]] : []));
  }
  return gaps;
}

/* What each stock's card shows of its past: the published formulas and weights, day by day. */
type PastPoint = [price: number, value: number, reach: number];
if (historyPart) {
  const calibration = readJson<Calibration>('src/lib/valuation/calibration.json');
  const found: Record<string, Record<string, PastPoint>> = {};
  for (const date of days.filter((_, at) => at % SHARDS === Number(historyPart.split('=')[1]))) {
    const riskFree = yieldOn(yields, date);
    if (riskFree === null) continue;
    const inputs = known(date);
    const peers = inputs.map(peerPoint);
    const before = market.filter((item) => item.date <= date);
    found[date] = Object.fromEntries(inputs.flatMap((input) => {
      const result = valueCompany(input, { peers, market: before, riskFree, calibration, recipes: RECIPES });
      const short = (value: number) => Number(value.toPrecision(4));
      return result.status === 'available' ? [[input.symbol, [short(input.price), short(result.value), result.band ? short(result.band.high / result.value) : 0]]] : [];
    }));
  }
  writeFileSync(`${DATA}/history-${historyPart.split('=')[1]}.json`, JSON.stringify(found));
  process.exit(0);
}
const observations: Observation[] = [];
const refusals: Record<string, number> = {};
for (const date of days) {
  const riskFree = yieldOn(yields, date);
  const later = `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
  if (riskFree === null) continue;
  const inputs = known(date);
  const peers: PeerPoint[] = inputs.map(peerPoint);
  const before = market.filter((item) => item.date <= date);
  for (const input of inputs) {
    const future = bySymbol.get(input.symbol)!.closes.find((item) => item.date === later)?.close;
    if (!future) continue;
    const result = valueCompany(input, { peers, market: before, riskFree, calibration: NO_TUNING, listAll: true, recipes: RECIPES });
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

  await inParallel('history');
  const past = Object.assign({}, ...Array.from({ length: SHARDS }, (_, index) => readJson(`${DATA}/history-${index}.json`))) as Record<string, Record<string, PastPoint>>;
  const shown = days.slice(-SHOWN_QUARTERS);
  const dataset = statSync(`${DATA}/prices/SPY.json`).mtime.toISOString().slice(0, 10);
  const quarters = days.slice(-VALUATION_CONFIG.relative.quarters);
  const gone = pastGaps(quarters);
  writeFileSync('src/lib/valuation/premiums.json', `${JSON.stringify({ dates: quarters, companies: Object.fromEntries(companies.flatMap(({ symbol }) => {
    const gaps = quarters.map((date) => gone[date]?.[symbol] ?? null);
    return gaps.some((gap) => gap !== null) ? [[symbol, gaps]] : [];
  })) })}\n`);
  const entries = companies.flatMap(({ symbol }) => {
    const points = shown.map((date) => past[date]?.[symbol] ?? null);
    if (points.filter(Boolean).length < 4) return [];
    const count: [number, number, number] = [0, 0, 0];
    days.forEach((date, at) => {
      const point = past[date]?.[symbol];
      const later = bySymbol.get(symbol)!.closes.find((item) => item.date === days[at + 4])?.close;
      if (!point || !point[2] || !later) return;
      count[later < point[1] / point[2] ? 0 : later > point[1] * point[2] ? 2 : 1] += 1;
    });
    return [[symbol, { points, past: count }]];
  });
  writeFileSync('src/lib/valuation/history.json', `${JSON.stringify({ asOf: dataset, dates: shown, companies: Object.fromEntries(entries) })}\n`);
}
