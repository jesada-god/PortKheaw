import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const ALICE = '00000000-0000-4000-8000-000000000001';
const BOB = '00000000-0000-4000-8000-000000000002';
const LIST = '00000000-0000-4000-8000-0000000000a1';
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/migrations/202612260001_watchlist_order.sql');

let db: PGlite;
const as = (user: string) => db.exec(`select set_config('test.uid', '${user}', false)`);
const save = (symbols: string[]) => db.query('select public.set_watchlist_order($1, $2)', [LIST, symbols]);
const saved = async () => (await db.query<{ symbol_order: string[] | null }>('select symbol_order from public.watchlists')).rows[0]!.symbol_order;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    create schema auth; grant usage on schema auth to public;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.watchlists (id uuid primary key, user_id uuid not null);
    create table public.watchlist_items (watchlist_id uuid references public.watchlists on delete cascade, symbol text not null);
    insert into public.watchlists values ('${LIST}', '${ALICE}');
    insert into public.watchlist_items values ('${LIST}', 'AAPL'), ('${LIST}', 'BRK.B'), ('${LIST}', 'NVDA');
  `);
  // Replaying a migration must be harmless.
  await db.exec(migration);
  await db.exec(migration);
});
afterAll(() => db.close());
beforeEach(async () => { await db.exec('reset role; update public.watchlists set symbol_order = null'); await as(ALICE); });

describe('the stored order', () => {
  it('is empty until the reader arranges the list', async () => {
    expect(await saved()).toBeNull();
  });

  it('keeps what the list holds, each symbol once, as dropped', async () => {
    await save(['nvda ', 'AAPL', 'GONE', 'NVDA', 'BRK.B']);
    expect(await saved()).toEqual(['NVDA', 'AAPL', 'BRK.B']);
  });

  it('refuses another reader\'s list, a signed-out caller and an empty order', async () => {
    await as(BOB);
    await expect(save(['NVDA'])).rejects.toMatchObject({ code: '42501' });
    await as('');
    await expect(save(['NVDA'])).rejects.toMatchObject({ code: '42501' });
    await as(ALICE);
    await expect(save([])).rejects.toMatchObject({ code: '22023' });
    expect(await saved()).toBeNull();
  });

  it('can be called when signed in and not otherwise', async () => {
    await db.exec('set role authenticated');
    await save(['NVDA']);
    await db.exec('set role anon');
    await expect(save(['AAPL'])).rejects.toMatchObject({ code: '42501' });
  });

  it('can be undone without losing a stock', async () => {
    await db.exec(read('docs/operations/watchlist-order-rollback.sql'));
    expect((await db.query('select 1 from public.watchlist_items')).rows).toHaveLength(3);
    await db.exec(migration);
  });
});
