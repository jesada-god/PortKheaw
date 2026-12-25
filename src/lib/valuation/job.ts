import 'server-only';
import { isoShift, splitFactor } from '@/src/lib/financials/companyfacts';
import { SecNotFoundError } from '@/src/lib/financials/sec-client';
import { readTickerMap } from '@/src/lib/financials/service';
import type { StockSplit } from '@/src/lib/financials/types';
import { MODEL_VERSION, VALUATION_CONFIG as C } from './config';
import { peerPoint, valueCompany, type Calibration, type CompanyInput, type MonthlyClose } from './engine';
import { earningsPoint, readCompanyFacts } from './facts';
import type { YieldPoint } from './sources/treasury';
import { yieldOn } from './sources/treasury';
import type { Digest, DueCompany, PriceBasis, SavedValuation, StoredCompany, UniverseCompany, ValuationStore } from './store';
import type { UnavailableReason, ValuationResult } from './types';

const TICKERS_URL = 'https://www.sec.gov/files/company_tickers.json';
const cikPath = (cik: string) => `CIK${cik.padStart(10, '0')}.json`;
/** A new report is noticed within this long of being filed. */
const RECHECK_MS = 6 * 60 * 60_000;
const CHECKS_PER_RUN = 100;
const WORKERS = 3;
/** Five years of month ends, and a year of filings before the first of them. */
const HISTORY_DAYS = Math.round(6.3 * 365.25);
/** Bump when facts.ts reads the accounts differently, so stored digests are redone. */
export const DIGEST_VERSION = 'facts-1';

export interface JobSources {
  sec: (url: string) => Promise<unknown>;
  splits: (symbol: string) => Promise<StockSplit[]>;
  closes: (symbols: readonly string[], session: string, from: string) => Promise<Map<string, MonthlyClose[]>>;
  yields: () => Promise<YieldPoint[]>;
}

export interface JobOptions {
  store: ValuationStore;
  sources: JobSources;
  universe: readonly UniverseCompany[];
  universeVersion: string;
  calibration: Calibration;
  /** The last finished trading day, `YYYY-MM-DD`. */
  session: string;
  /** Reading accounts stops after this long, leaving time to value and save. */
  readBudgetMs?: number;
  now?: () => number;
  log?: (event: string, detail: Record<string, unknown>) => void;
}

const report: NonNullable<JobOptions['log']> = (event, detail) => console.info(JSON.stringify({ event, ...detail }));
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

interface Submissions { name?: string; sic?: string; filings?: { recent?: { accessionNumber?: string[]; form?: string[] } } }

/** The newest periodic report. Its number changes when, and only when, there is a new one. */
export function latestReport(submissions: Submissions): { accession: string; amendment: boolean } | null {
  const recent = submissions.filings?.recent;
  const at = recent?.form?.findIndex((form) => /^(?:10-[KQ]T?|20-F|40-F)(?:\/A)?$/.test(form)) ?? -1;
  const accession = recent?.accessionNumber?.[at];
  return accession ? { accession, amendment: recent!.form![at]!.endsWith('/A') } : null;
}

/**
 * True once company facts carry the report; they can trail the filing by a few
 * minutes. An amendment often restates no figures, so it is not waited for.
 */
const carriesReport = (payload: unknown, report: ReturnType<typeof latestReport>) =>
  report === null || report.amendment || JSON.stringify(payload).includes(`"${report.accession}"`);

export async function refreshCompany(company: DueCompany, sources: JobSources, session: string, tickers = () => sources.sec(TICKERS_URL).then(readTickerMap)): Promise<{
  digest?: Digest; cik?: string; sic?: string; name?: string; accession?: string;
}> {
  let cik = company.cik;
  if (!cik) {
    const map = await tickers();
    cik = Object.hasOwn(map, company.symbol) ? map[company.symbol]! : null;
    if (!cik) return { digest: { status: 'no-statements' } };
  }
  const submissions = await sources.sec(`https://data.sec.gov/submissions/${cikPath(cik)}`) as Submissions;
  const report = latestReport(submissions);
  const accession = report?.accession;
  const identity = { cik, sic: submissions.sic || undefined, name: submissions.name || undefined, accession };
  if (!company.reread && accession !== undefined && accession === company.accession) return identity;
  let facts: unknown;
  try {
    facts = await sources.sec(`https://data.sec.gov/api/xbrl/companyfacts/${cikPath(cik)}`);
  } catch (error) {
    if (error instanceof SecNotFoundError) return { ...identity, digest: { status: 'no-statements' } };
    throw error;
  }
  const caughtUp = carriesReport(facts, report);
  if (!company.reread && !caughtUp) throw new Error('New report is not in company facts yet');
  // Not noted as read, so the next check asks again.
  if (!caughtUp) identity.accession = undefined;
  // Without split dates, shares and prices could be on different bases, so this
  // throws and the stored digest stays until the next attempt.
  const read = readCompanyFacts(facts, await sources.splits(company.symbol), isoShift(session, -HISTORY_DAYS));
  if (read.status !== 'ok') return { ...identity, digest: { status: read.status } };
  return { ...identity, digest: { status: 'ok', fundamentals: read.timeline.at(-1)!, earnings: read.timeline.map(earningsPoint), splits: read.splits } };
}

/**
 * Whether the digest's share count and today's prices are on one split basis.
 *
 * Prices are restated the day a share splits; the digest is not. The close stored
 * last time, read again now, shows any restatement the digest does not know of.
 */
export function basisAgrees(basis: PriceBasis | null, closes: readonly MonthlyClose[], splits: readonly StockSplit[]): boolean {
  const again = basis && closes.find((item) => item.date === basis.date);
  if (!basis || !again) return true;
  const expected = splitFactor(basis.date, splits) / basis.factor;
  return Math.abs(basis.close / again.close / expected - 1) < 0.03;
}

export function valueAll(companies: readonly StoredCompany[], context: {
  closes: ReadonlyMap<string, MonthlyClose[]>; market: readonly MonthlyClose[]; riskFree: number; session: string; calibration: Calibration;
}): { items: SavedValuation[]; unpriced: string[] } {
  const { session } = context;
  const items: SavedValuation[] = [];
  const unpriced: string[] = [];
  const inputs: Array<{ company: StoredCompany; input: CompanyInput; splits: StockSplit[] }> = [];
  const refuse = (company: StoredCompany, reason: UnavailableReason, reread = false) => {
    const result: ValuationResult = { status: 'unavailable', reason, category: null, modelVersion: MODEL_VERSION, date: session, price: null, statement: null, methods: [] };
    items.push({ symbol: company.symbol, result, basis: null, reread });
  };
  for (const company of companies) {
    const { digest } = company;
    if (digest.status !== 'ok') { refuse(company, digest.status); continue; }
    const closes = context.closes.get(company.symbol) ?? [];
    const price = closes.at(-1);
    // No trade this month: suspended or renamed. The last value stays, with its date.
    if (!price || price.date !== session) { unpriced.push(company.symbol); continue; }
    if (!basisAgrees(company.basis, closes, digest.splits)) { refuse(company, 'pending', true); continue; }
    if (!company.cik || !company.sic) { refuse(company, 'not-enough-data'); continue; }
    inputs.push({
      company, splits: digest.splits,
      input: { symbol: company.symbol, cik: company.cik, sic: company.sic, fundamentals: digest.fundamentals, earnings: digest.earnings, closes, price: price.close, date: session },
    });
  }
  const peers = inputs.map(({ input }) => peerPoint(input));
  for (const { input, splits } of inputs) {
    const result = valueCompany(input, { peers, market: context.market, riskFree: context.riskFree, calibration: context.calibration });
    const settled = input.closes.at(-2);
    items.push({ symbol: input.symbol, result, reread: false, basis: settled ? { ...settled, factor: splitFactor(settled.date, splits) } : null });
  }
  return { items, unpriced };
}

export async function runValuationJob(options: JobOptions) {
  const { store, sources, session, universe } = options;
  const now = options.now ?? Date.now;
  const log = options.log ?? report;
  const started = now();
  const deadline = started + (options.readBudgetMs ?? 20_000);

  if (await store.getState('universe') !== options.universeVersion) {
    await store.syncUniverse(universe);
    await store.setState('universe', options.universeVersion);
  }

  /* 1. Which companies have filed something new? */
  const due = await store.due(DIGEST_VERSION, new Date(now() - RECHECK_MS), CHECKS_PER_RUN);
  // One list for the whole run, fetched only if a company needs it.
  let list: Promise<Record<string, string>> | null = null;
  const tickers = () => list ??= sources.sec(TICKERS_URL).then(readTickerMap);
  let next = 0;
  let checked = 0;
  let reread = 0;
  let failed = 0;
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    while (next < due.length && now() < deadline) {
      const company = due[next++]!;
      try {
        const found = await refreshCompany(company, sources, session, tickers);
        await store.saveCompany({ symbol: company.symbol, ...found, ...(found.digest ? { digest_version: DIGEST_VERSION } : {}) });
        checked += 1;
        if (found.digest) reread += 1;
      } catch (error) {
        failed += 1;
        log('valuation_company_failed', { symbol: company.symbol, reason: message(error) });
        await store.failCompany(company.symbol, message(error));
      }
    }
  }));

  /* 2. Value everything after a new close, or when any accounts changed. */
  const last = await store.getState('valued') as { session?: string; model?: string } | null;
  const newSession = last?.session !== session || last?.model !== MODEL_VERSION;
  if (!newSession && reread === 0) return { session, checked, reread, failed, valued: 0 };

  const companies = await store.companies();
  const symbols = companies.filter((company) => company.digest.status === 'ok').map((company) => company.symbol);
  const from = isoShift(session, -Math.round((C.beta.months + 2) * 30.44));
  const [closes, riskFree] = await Promise.all([sources.closes([...symbols, 'SPY'], session, from), bondYield(options, session)]);
  const market = closes.get('SPY') ?? [];
  if (market.at(-1)?.date !== session) throw new Error('No market price for the session');
  const { items, unpriced } = valueAll(companies, { closes, market, riskFree, session, calibration: options.calibration });
  // A price source that answered for few shares must not be mistaken for a finished day.
  const complete = unpriced.length <= Math.max(10, symbols.length * 0.1);
  if (unpriced.length) log('valuation_unpriced', { session, count: unpriced.length, symbols: unpriced.slice(0, 20) });
  const valued = await store.saveResults(items);
  if (complete) await store.setState('valued', { session, model: MODEL_VERSION });
  return { session, checked, reread, failed, valued, available: items.filter((item) => item.result.status === 'available').length, unpriced: unpriced.length, ...(complete ? {} : { pricesMissing: true }), tookMs: now() - started };
}

/** The published yield; the last stored one if the source is down and it is still recent. */
async function bondYield({ store, sources, log = report }: JobOptions, session: string): Promise<number> {
  try {
    const points = await sources.yields();
    await store.setState('yields', points.slice(-15));
    const value = yieldOn(points, session);
    if (value !== null) return value;
  } catch (error) {
    log('valuation_yield_failed', { reason: message(error) });
  }
  const value = yieldOn((await store.getState('yields') ?? []) as YieldPoint[], session);
  if (value === null) throw new Error('No recent 10-year yield');
  return value;
}
