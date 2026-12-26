import 'server-only';
import { z } from 'zod';
import { createAdminClient } from '@/src/lib/supabase/admin';
import type { EarningsPoint, Fundamentals } from './facts';
import type { QueueRow } from './queue';
import type { MarketFigures, ValuationResult } from './types';
import type { StockSplit } from '@/src/lib/financials/types';

/** Calls one SQL function and returns its JSON. Tests bind it to a local Postgres. */
export type ValuationRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
/** One company's columns, or `null` when it is not in the table. */
export type ReadCompany = (symbol: string, columns: string) => Promise<unknown>;

export class ValuationStoreError extends Error {
  constructor(readonly operation: string, readonly code: string) {
    super(`Valuation store ${operation} failed: ${code}`);
    this.name = 'ValuationStoreError';
  }
  /** The migration has not been applied to this database yet. */
  get missingSchema() { return this.code === 'PGRST202' || this.code === '42883' || this.code === '42P01'; }
}

/** A company's accounts as the daily run needs them, or why they cannot be used. */
export type Digest = (
  | { status: 'ok'; fundamentals: Fundamentals; earnings: EarningsPoint[]; splits: StockSplit[] }
  | { status: 'foreign-currency' | 'foreign-filer' | 'no-statements' }
) & {
  /** Asked for only where the filings fall short. `null`: asked, none found. Absent: never asked. */
  figures?: MarketFigures | null;
  /** As registered, for sorting a company nobody has sorted. */
  name?: string;
};

/** A past month-end close, and the splits after it that the digest already covered. */
export interface PriceBasis { date: string; close: number; factor: number }

const dueSchema = z.object({ symbol: z.string(), cik: z.string().nullable(), sic: z.string().nullable(), accession: z.string().nullable(), reread: z.boolean() });
export type DueCompany = z.infer<typeof dueSchema>;

const companySchema = z.object({
  symbol: z.string(), cik: z.string().nullable(), sic: z.string().nullable(), in_universe: z.boolean(),
  digest: z.custom<Digest>((value) => typeof (value as Digest | null)?.status === 'string'), digest_at: z.string(),
  basis: z.object({ date: z.string(), close: z.number(), factor: z.number() }).nullable(),
  as_of: z.string().nullable(), computed_at: z.string().nullable(),
});
export type StoredCompany = z.infer<typeof companySchema>;

export interface SavedValuation {
  symbol: string;
  result: ValuationResult;
  basis: PriceBasis | null;
  /** The digest no longer matches the prices: read the accounts again. */
  reread: boolean;
}

export interface UniverseCompany { symbol: string; cik: string; sic: string; name: string }

/** What a day's history row keeps: enough to redraw the number and explain a move. */
function historyDetail(result: ValuationResult) {
  const methods = Object.fromEntries(result.methods.map(({ id, value, weight }) => [id, [Number(value.toPrecision(6)), Number(weight.toFixed(4))]]));
  if (result.status === 'unavailable') return { reason: result.reason, methods };
  const { category, profile, riskFree, beta, wacc, growthStart, cashMargin, netMargin, shares } = result.assumptions;
  return {
    methods, filed: result.statement.filedAt, reasons: result.reasons.map((reason) => reason.id), rough: result.rough ?? [],
    // Kept day by day: past forecasts cannot be had later, and testing them needs a record.
    band: result.band, nextYearEps: result.nextYearEps, quality: result.quality?.items.map(({ id, value, place }) => [id, Number(value.toPrecision(4)), place]),
    assumptions: { category, profile, riskFree, beta, wacc, growthStart, cashMargin, netMargin, shares },
  };
}

const PAGE = 200;

const queueSchema = z.object({ created_at: z.string(), digest_at: z.string().nullable(), attempts: z.number(), next_attempt_at: z.string().nullable() });

export function createValuationStore(rpc: ValuationRpc, readCompany: ReadCompany) {
  return {
    syncUniverse: async (items: readonly UniverseCompany[]) => { await rpc('valuation_sync_universe', { p_items: items }); },
    due: async (version: string, checkedBefore: Date, limit: number) =>
      z.array(dueSchema).parse(await rpc('valuation_due', { p_version: version, p_checked_before: checkedBefore.toISOString(), p_limit: limit })),
    saveCompany: async (company: { symbol: string; cik?: string; sic?: string; name?: string; accession?: string; digest?: Digest; digest_version?: string }) => {
      await rpc('valuation_save_company', { p_company: company });
    },
    failCompany: async (symbol: string, error: string) => { await rpc('valuation_fail_company', { p_symbol: symbol, p_error: error }); },
    companies: async (): Promise<StoredCompany[]> => {
      const all: StoredCompany[] = [];
      for (let after = ''; ;) {
        const page = z.array(companySchema).parse(await rpc('valuation_companies_page', { p_after: after, p_limit: PAGE }));
        all.push(...page);
        if (page.length < PAGE) return all;
        after = page.at(-1)!.symbol;
      }
    },
    saveResults: async (items: readonly SavedValuation[]) => {
      let saved = 0;
      for (let index = 0; index < items.length; index += PAGE) {
        saved += z.number().parse(await rpc('valuation_save_results', {
          p_items: items.slice(index, index + PAGE).map(({ symbol, result, basis, reread }) => ({
            symbol, as_of: result.date, status: result.status, fair_value: result.status === 'available' ? result.value : null,
            price: result.price, model_version: result.modelVersion, result, detail: historyDetail(result), basis, reread,
          })),
        }));
      }
      return saved;
    },
    /** `null`: never asked for. `result` null: queued, not valued yet. */
    view: async (symbol: string): Promise<{ result: ValuationResult | null; computedAt: string | null } | null> => {
      const row = z.object({ result: z.custom<ValuationResult | null>(), computed_at: z.string().nullable() }).nullable().parse(await rpc('valuation_view', { p_symbol: symbol }));
      return row && { result: row.result, computedAt: row.computed_at };
    },
    request: async (symbol: string) => z.enum(['queued', 'fund', 'unknown']).parse(await rpc('valuation_request', { p_symbol: symbol })),
    /** Where a company stands in the queue. `null`: not in it. The error text is not read. */
    queue: async (symbol: string): Promise<QueueRow | null> => {
      const row = queueSchema.nullable().parse(await readCompany(symbol, 'created_at, digest_at, attempts, next_attempt_at'));
      return row && { createdAt: row.created_at, digestAt: row.digest_at, attempts: row.attempts, nextAttemptAt: row.next_attempt_at };
    },
    getState: async (key: string) => rpc('valuation_get_state', { p_key: key }),
    setState: async (key: string, value: unknown) => { await rpc('valuation_set_state', { p_key: key, p_value: value }); },
  };
}
export type ValuationStore = ReturnType<typeof createValuationStore>;

/** The store on the service role, or `null` when this deployment has no database. */
export function getValuationStore(): ValuationStore | null {
  const client = createAdminClient();
  if (!client) return null;
  // The functions' argument types are asserted by the tests that run the real SQL.
  const call = client.rpc.bind(client) as unknown as (
    name: string, args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
  return createValuationStore(async (name, args) => {
    const { data, error } = await call(name, args);
    if (error) throw new ValuationStoreError(name, error.code || 'unknown');
    return data;
  }, async (symbol, columns) => {
    const { data, error } = await client.from('valuation_companies' as never).select(columns).eq('symbol', symbol).maybeSingle();
    if (error) throw new ValuationStoreError('valuation_companies', error.code || 'unknown');
    return data;
  });
}
