import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The database half of "แตกหุ้น / รวมหุ้น", run against a real PostgreSQL
 * replaying the real migration chain, then the split migration.
 *
 * Every claim here is about what the ledger will and will not accept, because
 * that is the part the application cannot fake: the validator, not the form,
 * decides whether 10 post-split shares of a 1-share holding can be sold.
 */
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const SPLIT_MIGRATION = '202612240001_portfolio_stock_split.sql';
const MIGRATION_CHAIN = [
  '202607180001_phase_1_auth.sql',
  '202607180003_phase_3_watchlist.sql',
  '202607180004_phase_4_portfolio_core.sql',
  '202607180005_phase_4_portfolio_options.sql',
  '202607180006_portfolio_currency_summary.sql',
  '202607180009_phase_7_alerts_notifications.sql',
  '202607300001_portfolio_ledger_source_of_truth.sql',
  '202607310001_portfolio_option_symbol_resolution.sql',
  '202607310002_multi_portfolios.sql',
  '202607310003_portfolio_bangkok_transaction_date.sql',
  '202608020002_transfer_cash_lint.sql',
  '202608020008_subscription_entitlements.sql',
  '202608030001_elite_trial_and_read_only.sql',
  '202608030002_admin_role_and_access_preview.sql',
  '202608030003_billing_subscriptions.sql',
  '202608040001_effective_access_tier.sql',
  '202608050008_option_chain_portfolio_purchase.sql',
  '202608070002_portfolio_asset_transfer_and_soft_delete.sql',
  '202608080001_portfolio_reset.sql',
];

const OWNER = '52e7b434-1dca-4636-88ab-ea9bdf063761';
const USER = '11111111-1111-4111-8111-111111111111';

const migration = (file: string) => readFileSync(resolve(process.cwd(), 'supabase/migrations', file), 'utf8');

let db: PGlite;

async function create(portfolio: string, type: string, fields: {
  symbol?: string; quantity?: number; price?: number; amount?: number; fee?: number; at: string;
}) {
  const result = await db.query<{ id: string }>(`
    select public.create_portfolio_ledger_transaction(
      $1, $2, $3, $4, $5, $6, $7, 'USD', null, $8::timestamptz, null,
      null, null, null, null, null, null, null, null, gen_random_uuid()
    ) as id
  `, [portfolio, type, fields.symbol ?? null, fields.quantity ?? null, fields.price ?? null,
      fields.amount ?? null, fields.fee ?? null, fields.at]);
  return result.rows[0].id;
}

async function openQuantity(portfolio: string, symbol: string) {
  const result = await db.query<{ q: string }>(
    `select public.portfolio_open_equity_quantity($1, $2)::text as q`, [portfolio, symbol],
  );
  return Number(result.rows[0].q);
}

async function newPortfolio(name: string, type: 'STOCK' | 'OPTION' = 'STOCK') {
  const result = await db.query<{ id: string }>(`select public.create_portfolio($1, $2) as id`, [name, type]);
  return result.rows[0].id;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create table auth.users (
      id uuid primary key,
      email text,
      raw_user_meta_data jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    insert into auth.users (id) values ('${OWNER}'), ('${USER}');
  `);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [USER]);
  for (const file of MIGRATION_CHAIN) await db.exec(migration(file));
  await db.exec(migration(SPLIT_MIGRATION));
  // Re-runnable: applying it twice must change nothing.
  await db.exec(migration(SPLIT_MIGRATION));
  await db.query(`
    insert into public.user_subscriptions (user_id, tier, status, current_period_end)
    values ($1, 'elite', 'active', now() + interval '365 days')
    on conflict (user_id) do update set tier = 'elite', status = 'active', current_period_end = now() + interval '365 days'
  `, [USER]);
});

describe('stock splits in the ledger', () => {
  it('lets the post-split shares be sold, and no more', async () => {
    const portfolio = await newPortfolio('Split');
    await create(portfolio, 'deposit', { amount: 2000, at: '2026-01-05 10:00:00+07' });
    await create(portfolio, 'acquisition', { symbol: 'NVDA', quantity: 1, price: 1000, fee: 0, at: '2026-01-06 10:00:00+07' });
    await create(portfolio, 'split', { symbol: 'NVDA', quantity: 10, price: 1, at: '2026-02-01 10:00:00+07' });
    expect(await openQuantity(portfolio, 'NVDA')).toBe(10);

    await create(portfolio, 'disposal', { symbol: 'NVDA', quantity: 4, price: 110, fee: 0, at: '2026-02-02 10:00:00+07' });
    expect(await openQuantity(portfolio, 'NVDA')).toBe(6);
    await expect(create(portfolio, 'disposal', { symbol: 'NVDA', quantity: 7, price: 110, fee: 0, at: '2026-02-03 10:00:00+07' }))
      .rejects.toThrow(/Disposal exceeds available quantity/);
  });

  it('handles a reverse split that does not divide evenly', async () => {
    const portfolio = await newPortfolio('Reverse');
    await create(portfolio, 'deposit', { amount: 1000, at: '2026-01-05 10:00:00+07' });
    await create(portfolio, 'acquisition', { symbol: 'SIRI', quantity: 10, price: 3, fee: 0, at: '2026-01-06 10:00:00+07' });
    await create(portfolio, 'split', { symbol: 'SIRI', quantity: 1, price: 3, at: '2026-02-01 10:00:00+07' });
    expect(await openQuantity(portfolio, 'SIRI')).toBeCloseTo(3.33333333, 8);
  });

  it('refuses a split of something not held, and one in an option portfolio', async () => {
    const stock = await newPortfolio('Nothing held');
    await expect(create(stock, 'split', { symbol: 'AAPL', quantity: 4, price: 1, at: '2026-02-01 10:00:00+07' }))
      .rejects.toThrow(/Split requires a held position/);
    const options = await newPortfolio('Contracts', 'OPTION');
    await expect(create(options, 'split', { symbol: 'AAPL', quantity: 4, price: 1, at: '2026-02-01 10:00:00+07' }))
      .rejects.toThrow(/does not accept stock transactions/);
  });

  it('refuses a split row carrying money', async () => {
    const portfolio = await newPortfolio('Money');
    await create(portfolio, 'deposit', { amount: 1000, at: '2026-01-05 10:00:00+07' });
    await create(portfolio, 'acquisition', { symbol: 'AAPL', quantity: 1, price: 100, fee: 0, at: '2026-01-06 10:00:00+07' });
    await expect(create(portfolio, 'split', { symbol: 'AAPL', quantity: 4, price: 1, fee: 1, at: '2026-02-01 10:00:00+07' }))
      .rejects.toThrow(/portfolio_transactions_split_fields|violates check constraint/);
  });

  it('still accepts every row shape it accepted before', async () => {
    const portfolio = await newPortfolio('Unchanged');
    await create(portfolio, 'deposit', { amount: 500, at: '2026-01-05 10:00:00+07' });
    await create(portfolio, 'initial_position', { symbol: 'MSFT', quantity: 2, price: 400, amount: 0, fee: 0, at: '2026-01-05 11:00:00+07' });
    await create(portfolio, 'dividend', { amount: 3, at: '2026-01-06 10:00:00+07' });
    await create(portfolio, 'fee', { amount: 1, at: '2026-01-06 11:00:00+07' });
    await create(portfolio, 'adjustment', { amount: -2, at: '2026-01-06 12:00:00+07' });
    expect(await openQuantity(portfolio, 'MSFT')).toBe(2);
    await expect(create(portfolio, 'deposit', { amount: 0, at: '2026-01-07 10:00:00+07' })).rejects.toThrow();
  });
});

describe('hide balances on the account', () => {
  it('adds a nullable column the owner can write through the existing policies', async () => {
    await db.exec(migration('202612240002_user_settings_hide_balances.sql'));
    await db.exec(migration('202612240002_user_settings_hide_balances.sql'));
    const columns = await db.query<{ column_name: string; is_nullable: string }>(`
      select column_name, is_nullable from information_schema.columns
      where table_schema = 'public' and table_name = 'user_settings' and column_name like 'hide_balances%'
      order by column_name
    `);
    expect(columns.rows).toEqual([
      { column_name: 'hide_balances', is_nullable: 'YES' },
      { column_name: 'hide_balances_updated_at', is_nullable: 'YES' },
    ]);
  });
});
