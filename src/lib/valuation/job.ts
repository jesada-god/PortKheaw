import 'server-only';
import { isoShift, splitFactor } from '@/src/lib/financials/companyfacts';
import { SecNotFoundError } from '@/src/lib/financials/sec-client';
import { readTickerMap } from '@/src/lib/financials/service';
import type { StockSplit } from '@/src/lib/financials/types';
import { MODEL_VERSION, VALUATION_CONFIG as C } from './config';
import { peerPoint, valueCompany, valueFromFigures, type Calibration, type CompanyInput, type MonthlyClose } from './engine';
import { earningsPoint, readCompanyFacts } from './facts';
import { isProfileId, profileOf, RECIPES, type ProfileId } from './recipes';
import type { Unsorted } from './sources/profile-model';
import type { YieldPoint } from './sources/treasury';
import { yieldOn } from './sources/treasury';
import type { Digest, DueCompany, PriceBasis, SavedValuation, StoredCompany, UniverseCompany, ValuationStore } from './store';
import { HISTORY_AS_OF, HISTORY_LAST, premiumsOf } from './history';
import { groupGaps, qualityOf } from './quality';
import { goingRates, marketValues, rowOf } from './relative';
import type { MarketFigures, UnavailableReason, ValuationHistory, ValuationResult } from './types';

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
  /** Whole-company figures, or `null` when the source does not know the company. */
  figures: (symbol: string) => Promise<MarketFigures | null>;
  /** Next fiscal year's mean analyst EPS, in dollars. Context for the card, never part of a value. */
  outlook?: (symbols: readonly string[]) => Promise<Map<string, number>>;
  /** Sorts companies nobody has sorted. Absent when no model is configured. */
  profiles?: (companies: readonly Unsorted[]) => Promise<Map<string, ProfileId | null>>;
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
  const at = recent?.form?.findIndex((form) => /^(?:10-[KQ]T?|20-F|40-F|6-K)(?:\/A)?$/.test(form)) ?? -1;
  const accession = recent?.accessionNumber?.[at];
  return accession ? { accession, amendment: /^6-K|\/A$/.test(recent!.form![at]!) } : null;
}

/**
 * True once company facts carry the report; they can trail the filing by a few
 * minutes. An amendment often restates no figures, and neither does a foreign
 * company's 6-K, so those are not waited for.
 */
const carriesReport = (payload: unknown, report: ReturnType<typeof latestReport>) =>
  report === null || report.amendment || JSON.stringify(payload).includes(`"${report.accession}"`);

const lacksFigures = (digest: Digest) => digest.status !== 'ok' || digest.fundamentals.shares === null;

/**
 * Fills what the filings leave out: a share count over every class (companies with
 * several state none), or, for a company whose accounts cannot be read, its profit and
 * sales. A source that is down throws, so the stored digest stays and is retried.
 */
async function withFigures(digest: Digest, symbol: string, sources: JobSources): Promise<Digest> {
  if (!lacksFigures(digest)) return digest;
  const figures = await sources.figures(symbol);
  if (digest.status !== 'ok' || !figures?.shares) return { ...digest, figures };
  const fundamentals = { ...digest.fundamentals, shares: figures.shares };
  return { ...digest, fundamentals, earnings: [...digest.earnings.slice(0, -1), earningsPoint(fundamentals)], figures };
}

export async function refreshCompany(company: DueCompany, sources: JobSources, session: string, tickers = () => sources.sec(TICKERS_URL).then(readTickerMap)): Promise<{
  digest?: Digest; cik?: string; sic?: string; name?: string; accession?: string;
}> {
  let cik = company.cik;
  if (!cik) {
    const map = await tickers();
    cik = Object.hasOwn(map, company.symbol) ? map[company.symbol]! : null;
    if (!cik) return { digest: await withFigures({ status: 'no-statements' }, company.symbol, sources) };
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
    if (error instanceof SecNotFoundError) return { ...identity, digest: await withFigures({ status: 'no-statements' }, company.symbol, sources) };
    throw error;
  }
  const caughtUp = carriesReport(facts, report);
  if (!company.reread && !caughtUp) throw new Error('New report is not in company facts yet');
  // Not noted as read, so the next check asks again.
  if (!caughtUp) identity.accession = undefined;
  // Without split dates, shares and prices could be on different bases, so this
  // throws and the stored digest stays until the next attempt.
  const read = readCompanyFacts(facts, await sources.splits(company.symbol), isoShift(session, -HISTORY_DAYS));
  if (read.status !== 'ok') return { ...identity, digest: await withFigures({ status: read.status }, company.symbol, sources) };
  const digest: Digest = { status: 'ok', fundamentals: read.timeline.at(-1)!, earnings: read.timeline.map(earningsPoint), splits: read.splits };
  return { ...identity, digest: await withFigures(digest, company.symbol, sources) };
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

/** One quarter's last session: `[price, value, reach, premium]` per share, as they stood that day. */
export interface QuarterRecord { date: string; companies: Record<string, [price: number, value: number, reach: number, premium: number | null]> }
const quarterOf = (date: string) => `${date.slice(0, 4)}-${Math.ceil(Number(date.slice(5, 7)) / 3)}`;

/** Finished quarters the history file lacks, and the one under way, whose record is replaced daily until it ends. */
export function recordQuarter(saved: readonly QuarterRecord[], today: QuarterRecord): QuarterRecord[] {
  return [...saved.filter(({ date }) => date > HISTORY_LAST && quarterOf(date) < quarterOf(today.date)), ...(today.date > HISTORY_LAST ? [today] : [])];
}

export function valueAll(companies: readonly StoredCompany[], context: {
  closes: ReadonlyMap<string, MonthlyClose[]>; market: readonly MonthlyClose[]; riskFree: number; session: string; calibration: Calibration;
  /** Kinds of business the model chose, for companies outside `profiles.json`. */
  sorted?: ReadonlyMap<string, ProfileId>;
  /** Quarter ends recorded since the history file was written. */
  quarters?: readonly QuarterRecord[];
}): { items: SavedValuation[]; unpriced: string[]; quarter: QuarterRecord } {
  const { session } = context;
  const items: SavedValuation[] = [];
  const unpriced: string[] = [];
  const inputs: Array<{ input: CompanyInput; basis: PriceBasis | null; reread: boolean; splits: readonly StockSplit[] }> = [];
  const abroad: Array<{ input: Parameters<typeof valueFromFigures>[0]; basis: PriceBasis | null }> = [];
  const refuse = (company: StoredCompany, reason: UnavailableReason, reread = false) => {
    const result: ValuationResult = { status: 'unavailable', reason, category: null, modelVersion: MODEL_VERSION, date: session, price: null, statement: null, methods: [] };
    items.push({ symbol: company.symbol, result, basis: null, reread });
  };
  for (const company of companies) {
    const { digest } = company;
    // Stored before figures were asked for: read again on the next run.
    const ask = lacksFigures(digest) && digest.figures === undefined;
    if (digest.status !== 'ok' && !digest.figures) { refuse(company, digest.status, ask); continue; }
    const closes = context.closes.get(company.symbol) ?? [];
    const price = closes.at(-1);
    // No trade this month: suspended or renamed. The last value stays, with its date.
    if (!price || price.date !== session) { unpriced.push(company.symbol); continue; }
    const splits = digest.status === 'ok' ? digest.splits : [];
    if (!basisAgrees(company.basis, closes, splits)) { refuse(company, 'pending', true); continue; }
    const common = { symbol: company.symbol, cik: company.cik ?? company.symbol, sic: company.sic ?? '', profile: profileOf(company.symbol) ?? context.sorted?.get(company.symbol) ?? null, price: price.close, date: session };
    const settled = closes.at(-2);
    const basis = settled ? { ...settled, factor: splitFactor(settled.date, splits) } : null;
    if (digest.status !== 'ok') { abroad.push({ basis, input: { ...common, figures: digest.figures!, refusal: digest.status } }); continue; }
    inputs.push({
      basis, reread: ask, splits,
      input: { ...common, fundamentals: digest.fundamentals, earnings: digest.earnings, closes },
    });
  }
  const peers = inputs.map(({ input }) => peerPoint(input));
  const past = (context.quarters ?? []).filter(({ date }) => date > HISTORY_LAST && quarterOf(date) < quarterOf(session));
  const paid = marketValues(inputs.flatMap(({ input }) => rowOf(input) ?? []));
  const rates = goingRates(paid, (symbol) => [...premiumsOf(symbol), ...past.map(({ companies: at }) => at[symbol]?.[3] ?? null)]);
  const quality = qualityOf(inputs.map(({ input }) => input));
  const kinds = new Map<ProfileId, ValuationResult[]>();
  const quarter: QuarterRecord = { date: session, companies: {} };
  for (const { input, basis, reread, splits } of inputs) {
    const result = valueCompany(input, { peers, market: context.market, riskFree: context.riskFree, calibration: context.calibration, recipes: RECIPES });
    items.push({ symbol: input.symbol, result, reread, basis });
    if (input.profile) kinds.set(input.profile, [...kinds.get(input.profile) ?? [], result]);
    if (result.status !== 'available') continue;
    const split = splitFactor(HISTORY_AS_OF, splits);
    if (split !== 1) result.splitSinceHistory = split;
    const own = quality.get(input.symbol);
    if (own) result.quality = own;
    const rate = rates.get(input.symbol);
    if (rate) result.goingRate = rate;
    const recent = past.flatMap(({ date, companies: at }): ValuationHistory['points'] => {
      const point = at[input.symbol];
      if (!point) return [];
      const factor = splitFactor(date, splits);
      const [price, value, reach] = point;
      return [{ date, price: price / factor, ...(reach ? { low: value / reach / factor, high: (value * reach) / factor } : {}) }];
    });
    if (recent.length) result.recent = recent;
    const short = (value: number) => Number(value.toPrecision(5));
    const market = paid.get(input.symbol);
    quarter.companies[input.symbol] = [
      short(result.price), short(result.value), result.band ? short(result.band.high / result.value) : 0, market === undefined ? null : short(Math.log(result.price / market)),
    ];
  }
  const gaps = groupGaps(kinds);
  for (const { result } of items) {
    const gap = result.status === 'available' && result.quality ? gaps.get(result.quality.kind) : undefined;
    if (gap !== undefined && result.status === 'available') result.quality = { ...result.quality!, gap };
  }
  for (const { input, basis } of abroad) {
    items.push({ symbol: input.symbol, result: valueFromFigures(input, { peers, riskFree: context.riskFree }), reread: false, basis });
  }
  return { items, unpriced, quarter };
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
  // Noted before the accounts are saved: a run that dies in between is finished by the next one.
  let noted: Promise<void> | null = null;
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    while (next < due.length && now() < deadline) {
      const company = due[next++]!;
      try {
        const found = await refreshCompany(company, sources, session, tickers);
        if (found.digest && found.name) found.digest.name = found.name;
        if (found.digest) await (noted ??= store.setState('unvalued', true));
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
  // Never noted counts as yes: accounts read by an earlier version may still be waiting.
  const unvalued = reread > 0 || await store.getState('unvalued') !== false;
  if (!newSession && !unvalued) return { session, checked, reread, failed, valued: 0 };

  const companies = await store.companies();
  const symbols = companies.filter(({ digest }) => digest.status === 'ok' || digest.figures).map((company) => company.symbol);
  const from = isoShift(session, -Math.round((C.beta.months + 2) * 30.44));
  const [closes, riskFree] = await Promise.all([sources.closes([...symbols, 'SPY'], session, from), bondYield(options, session)]);
  const sorted = await sortUnknown(options, companies, now());
  const outlook = await nextYearEps(options, companies.map((company) => company.symbol));
  const market = closes.get('SPY') ?? [];
  if (market.at(-1)?.date !== session) throw new Error('No market price for the session');
  const quarters = (await store.getState('quarters') ?? []) as QuarterRecord[];
  const { items, unpriced, quarter } = valueAll(companies, { closes, market, riskFree, session, calibration: options.calibration, sorted, quarters });
  for (const { symbol, result } of items) {
    const eps = outlook[symbol];
    if (result.status === 'available' && typeof eps === 'number') result.nextYearEps = eps;
  }
  // A price source that answered for few shares must not be mistaken for a finished day.
  const complete = unpriced.length <= Math.max(10, symbols.length * 0.1);
  /*
    Never valued and not trading: say so, or its page would promise a value forever.
    Every later run values it again, so a price that turns up replaces this.
  */
  const fresh = new Set(companies.flatMap(({ symbol, computed_at }) => computed_at === null ? [symbol] : []));
  if (complete) items.push(...unpriced.filter((symbol) => fresh.has(symbol)).map((symbol): SavedValuation => ({
    symbol, basis: null, reread: false,
    result: { status: 'unavailable', reason: 'no-price', category: null, modelVersion: MODEL_VERSION, date: session, price: null, statement: null, methods: [] },
  })));
  if (unpriced.length) log('valuation_unpriced', { session, count: unpriced.length, symbols: unpriced.slice(0, 20) });
  const valued = await store.saveResults(items);
  await store.setState('bands', { session, bands: Object.fromEntries(items.flatMap(({ symbol, result }) =>
    result.status === 'available' && result.band ? [[symbol, [result.band.low, result.band.high].map((value) => Number(value.toPrecision(5)))]] : [])) });
  // A half-priced day must not stand for a whole quarter.
  if (complete) await store.setState('quarters', recordQuarter(quarters, quarter));
  if (complete) await store.setState('valued', { session, model: MODEL_VERSION });
  if (complete) await store.setState('unvalued', false);
  return { session, checked, reread, failed, valued, available: items.filter((item) => item.result.status === 'available').length, unpriced: unpriced.length, ...(complete ? {} : { pricesMissing: true }), tookMs: now() - started };
}

/** How long the last forecasts stand in when the source is down. */
const OUTLOOK_DAYS = 7;

/** Asked once a day. Values never depend on it, so a failure only leaves a line off the card. */
async function nextYearEps({ store, sources, session, log = report }: JobOptions, symbols: readonly string[]): Promise<Record<string, number>> {
  if (!sources.outlook) return {};
  const saved = await store.getState('outlook') as { session?: string; eps?: Record<string, number> } | null;
  if (saved?.session === session && saved.eps) return saved.eps;
  try {
    const eps = Object.fromEntries(await sources.outlook(symbols));
    await store.setState('outlook', { session, eps });
    return eps;
  } catch (error) {
    log('valuation_outlook_failed', { reason: message(error) });
    return saved?.eps && saved.session && saved.session >= isoShift(session, -OUTLOOK_DAYS) ? saved.eps : {};
  }
}

const PROFILES_PER_CALL = 25;
const PROFILE_CALLS_PER_DAY = 4;

/**
 * Asks the model what kind of business each unsorted company is, once per company.
 * Its answer is one name from a fixed list. Whatever goes wrong here, the company is
 * valued by its industry code instead, so a failure is logged and never raised.
 */
async function sortUnknown({ store, sources, log = report }: JobOptions, companies: readonly StoredCompany[], now: number): Promise<Map<string, ProfileId>> {
  const day = new Date(now).toISOString().slice(0, 10);
  const saved = await store.getState('profiles') as { kinds?: Record<string, unknown>; day?: string; calls?: number } | null;
  const kinds = { ...saved?.kinds };
  const calls = saved?.day === day ? saved.calls ?? 0 : 0;
  const unknown = companies.filter(({ symbol }) => !profileOf(symbol) && !Object.hasOwn(kinds, symbol)).slice(0, PROFILES_PER_CALL);
  if (sources.profiles && unknown.length && calls < PROFILE_CALLS_PER_DAY) {
    let failed: string | null = null;
    try {
      const found = await sources.profiles(unknown.map(({ symbol, sic, digest }) => ({ symbol, sic, name: digest.name ?? null })));
      for (const [symbol, kind] of found) kinds[symbol] = kind;
    } catch (error) {
      failed = message(error);
    }
    // A failed call counts too, so an outage cannot use up the day's quota.
    await store.setState('profiles', { kinds, day, calls: calls + 1 });
    log(failed ? 'valuation_profiles_failed' : 'valuation_profiles_sorted', { asked: unknown.length, ...(failed ? { reason: failed } : {}) });
  }
  return new Map(Object.entries(kinds).flatMap(([symbol, kind]) => isProfileId(kind) ? [[symbol, kind] as const] : []));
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
