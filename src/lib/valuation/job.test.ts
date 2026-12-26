import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecNotFoundError } from '@/src/lib/financials/sec-client';
import { createValuationDatabase } from '@/src/test/valuation-db';
import type { MonthlyClose } from './engine';
import { companyFacts, yearsOf } from './fixtures';
import { basisAgrees, latestReport, recordQuarter, runValuationJob, type JobSources } from './job';
import type { ValuationStore } from './store';

// As if the file had been written a quarter before these runs.
vi.mock('./history', async (original) => ({ ...await original<typeof import('./history')>(), HISTORY_LAST: '2023-12-31' }));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SESSION = '2024-04-30';
const UNIVERSE = Array.from({ length: 7 }, (_, index) => ({ symbol: `CO${index}`, cik: String(1000 + index), sic: '3999', name: `Company ${index}` }));
const NONE = { useTuned: false, errors: {} };
const accession = '0000000001-23-000004';
let database: Awaited<ReturnType<typeof createValuationDatabase>>;
let store: ValuationStore;

beforeAll(async () => { database = await createValuationDatabase(); store = database.store; });
afterAll(async () => { await database.db.close(); });
beforeEach(() => database.reset());

const monthEnds = Array.from({ length: 63 }, (_, index) => new Date(Date.UTC(2019, 3 + index, 0)).toISOString().slice(0, 10));
const priced = (last: number, session = SESSION): MonthlyClose[] => monthEnds.filter((date) => date <= session)
  .map((date, index) => ({ date, close: last * (index % 2 ? 1.02 : 1) }));

function sources(change: Partial<JobSources> = {}) {
  const facts = companyFacts(yearsOf(2018, 6, 0.05));
  const sec = vi.fn(async (url: string): Promise<unknown> => url.includes('/submissions/')
    ? { name: 'Company', sic: '3999', filings: { recent: { accessionNumber: ['0000000001-24-000001', accession], form: ['8-K', '10-K'] } } }
    : url.includes('company_tickers') ? { 0: { ticker: 'NEWCO', cik_str: 55 } } : facts);
  return {
    sec, splits: vi.fn(async () => []), yields: vi.fn(async () => [{ date: SESSION, value: 0.045 }]),
    closes: vi.fn(async (symbols: readonly string[], session: string) => new Map(symbols.map((symbol, index) => [symbol, priced(symbol === 'SPY' ? 500 : 18 + index, session)]))),
    figures: vi.fn(async () => null),
    ...change,
  } satisfies JobSources;
}
const log = vi.fn();
const run = (from: JobSources, change: Partial<Parameters<typeof runValuationJob>[0]> = {}) =>
  runValuationJob({ store, sources: from, universe: UNIVERSE, universeVersion: 'v1', calibration: NONE, session: SESSION, log, ...change });
const history = async () => (await database.db.query<{ symbol: string; as_of: string }>('select symbol, as_of::text from public.valuation_history')).rows;

describe('a run', () => {
  it('reads the accounts, values every company and keeps the day', async () => {
    expect(await run(sources())).toMatchObject({ checked: 7, reread: 7, failed: 0, valued: 7, available: 7 });
    const view = await store.view('CO1');
    if (view?.result?.status !== 'available') throw new Error('no value');
    expect(view.result.value).toBeGreaterThan(0);
    expect(view.result.statement).toEqual({ periodEnd: '2023-12-31', filedAt: '2024-02-15', form: '10-K' });
    expect(await history()).toHaveLength(7);
  });

  it('does nothing twice for the same day and the same reports', async () => {
    await run(sources());
    const again = sources();
    expect(await run(again)).toMatchObject({ checked: 0, valued: 0 });
    expect(again.sec).not.toHaveBeenCalled();
    expect(again.closes).not.toHaveBeenCalled();
  });

  it('asks only which report is newest when nothing was filed, and adds a row for a new day', async () => {
    await run(sources());
    const next = sources();
    const later = Date.now() + 7 * 60 * 60_000;
    next.yields = vi.fn(async () => [{ date: '2024-05-31', value: 0.045 }]);
    expect(await run(next, { session: '2024-05-31', now: () => later })).toMatchObject({ checked: 7, reread: 0, valued: 7 });
    expect(vi.mocked(next.sec).mock.calls.every(([url]) => url.includes('/submissions/'))).toBe(true);
    expect(await history()).toHaveLength(14);
  });
});

describe('when something fails', () => {
  it('keeps the last value and its date, and logs why', async () => {
    await run(sources());
    const before = await store.view('CO1');
    const broken = sources({ closes: vi.fn(async () => { throw new Error('prices are down'); }) });
    await expect(run(broken, { session: '2024-05-31' })).rejects.toThrow('prices are down');
    expect(await store.view('CO1')).toEqual(before);
    const down = sources({ sec: vi.fn(async () => { throw new Error('SEC responded 503'); }) });
    log.mockClear();
    await run(down, { now: () => Date.now() + 7 * 60 * 60_000 });
    expect(await store.view('CO1')).toEqual(before);
    expect(log).toHaveBeenCalledWith('valuation_company_failed', { symbol: expect.stringMatching(/^CO/), reason: 'SEC responded 503' });
  });

  it('waits before asking again about a company that failed', async () => {
    await run(sources({ sec: vi.fn(async () => { throw new Error('SEC responded 503'); }) }), {}).catch(() => undefined);
    const next = sources();
    await run(next).catch(() => undefined);
    expect(next.sec).not.toHaveBeenCalled();
  });

  it('uses the stored bond yield for a few days, never an old or made-up one', async () => {
    await run(sources());
    const noYield = () => sources({ yields: vi.fn(async () => { throw new Error('down'); }) });
    expect(await run(noYield(), { session: '2024-05-31' }).catch((error: Error) => error.message)).toBe('No recent 10-year yield');
  });

  it('leaves a share without a price today on its last value', async () => {
    await run(sources());
    const partial = sources({ yields: vi.fn(async () => [{ date: '2024-05-31', value: 0.045 }]) });
    partial.closes = vi.fn(async (symbols: readonly string[], session: string) => new Map(symbols.filter((symbol) => symbol !== 'CO3').map((symbol) => [symbol, priced(20, session)] as const)));
    await run(partial, { session: '2024-05-31' });
    expect((await store.view('CO3'))?.result?.date).toBe(SESSION);
    expect((await store.view('CO1'))?.result?.date).toBe('2024-05-31');
  });
});

describe('a report the regulator has not published as data yet', () => {
  it('keeps the old accounts and asks again later', async () => {
    await run(sources());
    const early = sources();
    const facts = companyFacts(yearsOf(2018, 6, 0.05));
    early.sec = vi.fn(async (url: string) => url.includes('/submissions/')
      ? { sic: '3999', filings: { recent: { accessionNumber: ['0000000001-24-000077'], form: ['10-Q'] } } } : facts);
    const report = await run(early, { now: () => Date.now() + 7 * 60 * 60_000 });
    expect(report).toMatchObject({ reread: 0, failed: 7 });
    expect((await store.view('CO1'))?.result?.status).toBe('available');
  });
  it('finds the newest periodic report among other filings', () => {
    expect(latestReport({ filings: { recent: { accessionNumber: ['a', 'b', 'c'], form: ['8-K', '10-Q', '10-K'] } } })).toEqual({ accession: 'b', amendment: false });
    expect(latestReport({ filings: { recent: { accessionNumber: ['a'], form: ['8-K'] } } })).toBeNull();
    // Never waited for: a 6-K rarely carries figures.
    expect(latestReport({ filings: { recent: { accessionNumber: ['a'], form: ['6-K'] } } })).toEqual({ accession: 'a', amendment: true });
  });
});

describe('a company its filings do not fully describe', () => {
  const figures = { shares: 100, eps: 2, revenue: 1500, periodEnd: '2024-03-31' };
  const without = (payload: ReturnType<typeof companyFacts>) => {
    const { WeightedAverageNumberOfDilutedSharesOutstanding: _, ...gaap } = payload.facts['us-gaap'];
    return { ...payload, facts: { 'us-gaap': gaap } };
  };
  const serving = (facts: unknown, change: Partial<JobSources> = {}) => {
    const usual = sources(change);
    return { ...usual, sec: vi.fn(async (url: string) => url.includes('companyfacts/CIK0000001002') ? facts : usual.sec(url)) };
  };
  it('takes the share count of every class from the market', async () => {
    const from = serving(without(companyFacts(yearsOf(2018, 6, 0.05))), { figures: vi.fn(async () => figures) });
    expect(await run(from)).toMatchObject({ available: 7 });
    expect(from.figures).toHaveBeenCalledTimes(1);
    expect(from.figures).toHaveBeenCalledWith('CO2');
  });
  it('values a foreign company on its last twelve months', async () => {
    await run(serving({ facts: { 'ifrs-full': {} } }, { figures: vi.fn(async () => figures) }));
    expect((await store.view('CO2'))?.result).toMatchObject({ status: 'available', rough: expect.arrayContaining(['foreign']) });
  });
  it('is tried again, not refused for good, when the market source is down', async () => {
    const report = await run(serving({ facts: { 'ifrs-full': {} } }, { figures: vi.fn(async () => { throw new Error('down'); }) }));
    expect(report).toMatchObject({ failed: 1, valued: 6 });
  });
  it('is read again once when it was stored before figures were asked for', async () => {
    await run(sources());
    await store.saveCompany({ symbol: 'CO2', digest: { status: 'foreign-currency' }, digest_version: 'facts-1' });
    await run(sources({ yields: vi.fn(async () => [{ date: '2024-05-31', value: 0.045 }]) }), { session: '2024-05-31' });
    expect((await store.due('facts-1', new Date(0), 10)).map((company) => company.symbol)).toContain('CO2');
    const next = serving({ facts: { 'ifrs-full': {} } }, { figures: vi.fn(async () => null), yields: vi.fn(async () => [{ date: '2024-05-31', value: 0.045 }]) });
    await run(next, { session: '2024-05-31' });
    expect(next.figures).toHaveBeenCalledTimes(1);
    expect((await store.due('facts-1', new Date(0), 10)).map((company) => company.symbol)).not.toContain('CO2');
  });
});

describe('a split between two readings of the accounts', () => {
  const basis = { date: '2024-03-31', close: 100, factor: 1 };
  it('is noticed from the restated price', () => {
    expect(basisAgrees(basis, [{ date: '2024-03-31', close: 100 }], [])).toBe(true);
    expect(basisAgrees(basis, [{ date: '2024-03-31', close: 10 }], [])).toBe(false);
    expect(basisAgrees(basis, [{ date: '2024-03-31', close: 10 }], [{ date: '2024-04-10', ratio: 10 }])).toBe(true);
    // Already known when the basis was stored: not counted a second time.
    expect(basisAgrees({ ...basis, factor: 10 }, [{ date: '2024-03-31', close: 100 }], [{ date: '2024-04-10', ratio: 10 }])).toBe(true);
  });
  it('withholds the number until the accounts are read again', async () => {
    await run(sources());
    const split = sources({ yields: vi.fn(async () => [{ date: '2024-05-31', value: 0.045 }]) });
    const usual = split.closes;
    split.closes = vi.fn(async (symbols: readonly string[], session: string, from: string) => {
      const closes = await usual(symbols, session, from);
      return new Map([...closes].map(([symbol, items]) => [symbol, symbol === 'CO2' ? items.map((item) => ({ ...item, close: item.close / 4 })) : items]));
    });
    await run(split, { session: '2024-05-31' });
    expect((await store.view('CO2'))?.result).toMatchObject({ status: 'unavailable', reason: 'pending' });
    expect((await store.due('facts-1', new Date(0), 10)).map((company) => company.symbol)).toEqual(['CO2']);
  });
});

describe('a company read but not valued', () => {
  it('is valued by the next run after one that died in between', async () => {
    await run(sources());
    await store.request('NEWCO');
    const died = sources({ closes: vi.fn(async () => { throw new Error('prices are down'); }) });
    await expect(run(died)).rejects.toThrow('prices are down');
    expect(await store.view('NEWCO')).toEqual({ result: null, computedAt: null });
    // Same day, nothing new to read: this run used to stop here, and so did every one after it.
    expect(await run(sources())).toMatchObject({ reread: 0, valued: 8 });
    expect((await store.view('NEWCO'))?.result?.status).toBe('available');
    expect(await run(sources())).toMatchObject({ valued: 0 });
  });
  it('is found when it was left behind before runs kept a note', async () => {
    await run(sources());
    await database.db.exec("delete from public.valuations where symbol = 'CO1'; delete from public.valuation_state where key = 'unvalued'");
    await run(sources());
    expect((await store.view('CO1'))?.result?.status).toBe('available');
  });
  it('says there is no price instead of waiting forever, and is valued once there is one', async () => {
    const without = sources();
    without.closes = vi.fn(async (symbols: readonly string[], session: string) => new Map(symbols.filter((symbol) => symbol !== 'CO3').map((symbol) => [symbol, priced(20, session)] as const)));
    await run(without);
    expect((await store.view('CO3'))?.result).toMatchObject({ status: 'unavailable', reason: 'no-price' });
    // Not tried again until there is something new.
    expect(await run(sources())).toMatchObject({ valued: 0 });
    await run(sources({ yields: vi.fn(async () => [{ date: '2024-05-31', value: 0.045 }]) }), { session: '2024-05-31' });
    expect((await store.view('CO3'))?.result?.status).toBe('available');
  });
});

describe('where a company stands in the queue', () => {
  it('is read without the error text', async () => {
    expect(await store.queue('NEWCO')).toBeNull();
    await store.request('NEWCO');
    expect(await store.queue('NEWCO')).toEqual({ createdAt: expect.any(String), digestAt: null, attempts: 0, nextAttemptAt: null });
    await store.failCompany('NEWCO', 'SEC responded 503');
    const failed = await store.queue('NEWCO');
    expect(failed).toMatchObject({ attempts: 1, nextAttemptAt: expect.any(String) });
    expect(JSON.stringify(failed)).not.toContain('SEC');
  });
});

describe('a stock a reader opened', () => {
  it('is queued once, only if it is a listed share', async () => {
    expect(await store.request('SPY')).toBe('fund');
    expect(await store.request('GONE')).toBe('unknown');
    expect(await store.request('NOPE')).toBe('unknown');
    expect(await store.request('NEWCO')).toBe('queued');
    expect(await store.request('BRK-B')).toBe('queued');
    expect(await store.view('NEWCO')).toEqual({ result: null, computedAt: null });
    expect(await store.view('SPY')).toBeNull();
  });
  it('is found by ticker and valued on the next run', async () => {
    await store.request('NEWCO');
    await run(sources());
    expect((await store.view('NEWCO'))?.result?.status).toBe('available');
  });
  it('says so when the regulator has no accounts for it', async () => {
    await store.request('NEWCO');
    const usual = sources();
    await run({ ...usual, sec: async (url) => { if (url.includes('companyfacts') && url.includes('0000000055')) throw new SecNotFoundError(url); return usual.sec(url); } });
    expect((await store.view('NEWCO'))?.result).toMatchObject({ status: 'unavailable', reason: 'no-statements' });
  });
});

it('keeps browser roles out of every table and function', async () => {
  const { rows } = await database.db.query<{ role: string; allowed: boolean }>(`
    select r.role, bool_or(has_table_privilege(r.role, t.oid, 'select') ) as allowed
    from (values ('anon'), ('authenticated')) r(role), pg_class t
    where t.relname like 'valuation%' and t.relkind = 'r' group by 1
    union all
    select r.role, bool_or(has_function_privilege(r.role, p.oid, 'execute'))
    from (values ('anon'), ('authenticated')) r(role), pg_proc p where p.proname like 'valuation_%' group by 1`);
  expect(rows).toHaveLength(4);
  expect(rows.every((row) => !row.allowed)).toBe(true);
});

describe('a company nobody has sorted', () => {
  it('is asked about once, and its kind decides the methods', async () => {
    const profiles = vi.fn(async (companies: readonly { symbol: string }[]) => new Map(companies.map(({ symbol }) => [symbol, symbol === 'CO1' ? 'chip' as const : null])));
    await run(sources({ profiles }));
    expect(profiles).toHaveBeenCalledTimes(1);
    expect(profiles.mock.calls[0]![0]).toHaveLength(7);
    const view = await store.view('CO1');
    expect(view?.result?.status === 'available' && view.result.assumptions.profile).toBe('chip');
    await run(sources({ profiles, yields: vi.fn(async () => [{ date: '2024-05-31', value: 0.045 }]) }), { session: '2024-05-31' });
    expect(profiles).toHaveBeenCalledTimes(1);
  });
  it('is valued by its industry when the model is down, a few tries a day at most', async () => {
    const profiles = vi.fn(async () => { throw new Error('quota'); });
    const now = Date.parse('2024-05-01T00:00:00Z');
    for (let index = 0; index < 6; index += 1) {
      const month = index % 2 ? '2024-05-31' : SESSION;
      const report = await run(sources({ profiles, yields: vi.fn(async () => [{ date: month, value: 0.045 }]) }), { session: month, now: () => now }).catch(() => null);
      if (index === 0) expect(report).toMatchObject({ available: 7 });
    }
    expect(profiles.mock.calls.length).toBeLessThanOrEqual(4);
    expect(log).toHaveBeenCalledWith('valuation_profiles_failed', { asked: 7, reason: 'quota' });
  });
});

describe('what analysts expect', () => {
  it('is asked once a day and kept beside the value, never in it', async () => {
    await run(sources());
    const before = (await store.view('CO1'))!.result!;
    database.reset && await database.reset();
    const outlook = vi.fn(async () => new Map([['CO1', 3.5]]));
    await run(sources({ outlook }));
    const after = (await store.view('CO1'))!.result!;
    expect(after).toEqual({ ...before, nextYearEps: 3.5 });
    expect((await store.view('CO2'))!.result).not.toHaveProperty('nextYearEps');
    expect(outlook).toHaveBeenCalledTimes(1);
  });
  it('falls back on last week\'s when the source is down, and drops older ones', async () => {
    const at = async (session: string, outlook: JobSources['outlook']) => {
      await run(sources({ outlook, yields: vi.fn(async () => [{ date: session, value: 0.045 }]) }), { session });
      return (await store.view('CO1'))!.result as { nextYearEps?: number };
    };
    const down = vi.fn(async () => { throw new Error('down'); });
    expect((await at(SESSION, vi.fn(async () => new Map([['CO1', 3.5]])))).nextYearEps).toBe(3.5);
    expect((await at('2024-05-31', down)).nextYearEps).toBeUndefined();
    expect(log).toHaveBeenCalledWith('valuation_outlook_failed', { reason: 'down' });
  });
});

describe('quarter ends after the history file', () => {
  const day = (date: string) => ({ date, companies: { A: [1, 2, 1.2, 0.1] as [number, number, number, number] } });
  it('replaces the quarter under way each day and keeps the finished ones', () => {
    const kept = recordQuarter([day('2030-09-30'), day('2030-11-05')], day('2030-11-06'));
    expect(kept.map((item) => item.date)).toEqual(['2030-09-30', '2030-11-06']);
    expect(recordQuarter(kept, day('2031-01-02')).map((item) => item.date)).toEqual(['2030-09-30', '2030-11-06', '2031-01-02']);
  });
  it('drops what the file already holds', () => {
    expect(recordQuarter([day('2020-03-31')], day('2020-06-30'))).toEqual([]);
  });
  it('is saved with the ranges, and read back into later results', async () => {
    const calibration = { ...NONE, band: { width: { firm: 0.5, wide: 0.5, pooled: 0.6 } } };
    await store.setState('quarters', [{ date: '2024-03-28', companies: { CO1: [10, 12, 1.5, null] } }]);
    await run(sources(), { calibration });
    const bands = await store.getState('bands') as { bands: Record<string, number[]> };
    expect(bands.bands.CO1).toHaveLength(2);
    expect((await store.view('CO1'))?.result).toMatchObject({ recent: [{ date: '2024-03-28', price: 10, low: 8, high: 18 }] });
    const kept = await store.getState('quarters') as Array<{ date: string; companies: Record<string, number[]> }>;
    expect(kept.map((item) => item.date)).toEqual(['2024-03-28', SESSION]);
    expect(kept[1]!.companies.CO1).toHaveLength(4);
  });
});
