import { PGlite } from '@electric-sql/pglite';
import { createValuationStore, ValuationStoreError, type ReadCompany, type ValuationRpc } from '@/src/lib/valuation/store';
import { readMigration } from './news-db';

export const VALUATION_MIGRATION = '202612250001_fair_value.sql';

/** Only the columns `valuation_request` reads, and Supabase's default grants. */
const APP_TABLES = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create table public.market_instruments (symbol text not null, asset_type text not null, status text not null);
  insert into public.market_instruments values ('NEWCO', 'Stock', 'active'), ('BRK.B', 'Stock', 'active'), ('SPY', 'ETF', 'active'), ('GONE', 'Stock', 'delisted');
`;

/** The real migration on a real Postgres, called as the role the app uses. */
export async function createValuationDatabase() {
  const db = new PGlite();
  await db.exec(APP_TABLES);
  await db.exec(readMigration(VALUATION_MIGRATION));
  // Re-runnable: applying it again changes nothing.
  await db.exec(readMigration(VALUATION_MIGRATION));
  await db.exec('set role service_role');
  const rpc: ValuationRpc = async (name, args) => {
    const keys = Object.keys(args);
    try {
      const { rows } = await db.query<{ value: unknown }>(
        `select public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(', ')}) as value`,
        keys.map((key) => typeof args[key] === 'object' && args[key] !== null ? JSON.stringify(args[key]) : key === 'p_value' ? JSON.stringify(args[key]) : args[key]),
      );
      return rows[0]!.value;
    } catch (cause) {
      throw new ValuationStoreError(name, (cause as { code?: string }).code ?? String(cause));
    }
  };
  const readCompany: ReadCompany = async (symbol, columns) => {
    const { rows } = await db.query<{ value: unknown }>(`select to_jsonb(c) as value from (select ${columns} from public.valuation_companies where symbol = $1) c`, [symbol]);
    return rows[0]?.value ?? null;
  };
  return { db, store: createValuationStore(rpc, readCompany), reset: () => db.exec('truncate public.valuation_companies, public.valuations, public.valuation_history, public.valuation_state cascade') };
}
