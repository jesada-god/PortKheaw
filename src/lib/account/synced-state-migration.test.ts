import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, expect, it, vi } from 'vitest';

/** The table behind "the same on every device", run on a real PostgreSQL. */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const file = (name: string) => readFileSync(resolve(process.cwd(), 'supabase/migrations', name), 'utf8');
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
let db: PGlite;

const as = async (user: string | null) => {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user ?? ''}', false);`);
  if (user) await db.exec('set role authenticated');
};
const put = (user: string, key: string, value: unknown) => db.query(
  `insert into public.user_synced_state (user_id, key, value) values ($1, $2, $3)
   on conflict (user_id, key) do update set value = excluded.value`, [user, key, value === null ? null : JSON.stringify(value)]);
const rows = async () => (await db.query<{ user_id: string; key: string }>('select user_id, key from public.user_synced_state order by user_id, key')).rows;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.closing (user_id uuid);
    create function public.reject_write_from_deleting_account() returns trigger language plpgsql security definer as $$
    begin
      if exists (select 1 from public.closing where user_id = auth.uid()) then raise exception 'ACCOUNT_DELETING'; end if;
      return coalesce(new, old);
    end $$;
    insert into auth.users values ('${ALICE}'), ('${BOB}');
  `);
  await db.exec(file('202612250006_user_synced_state.sql'));
  await db.exec(file('202612250006_user_synced_state.sql'));
});

it('lets an account keep its own values and nobody else’s', async () => {
  await as(BOB);
  await put(BOB, 'theme', 'orchid');
  await as(ALICE);
  await put(ALICE, 'theme', 'cosmic');
  await put(ALICE, 'theme', 'bitswap');
  await put(ALICE, 'strike-lines:BRK.B', []);
  await put(ALICE, 'simulator-draft', null);
  expect((await rows()).every((row) => row.user_id === ALICE)).toBe(true);
  expect(await rows()).toHaveLength(3);
  await expect(put(BOB, 'theme', 'cosmic')).rejects.toThrow(/row-level security/);
});

it('refuses a key of the wrong shape and a value too large to be one', async () => {
  await as(ALICE);
  await expect(put(ALICE, 'Theme!', 1)).rejects.toThrow(/check/);
  await expect(put(ALICE, 'chart', 'x'.repeat(60_001))).rejects.toThrow(/check/);
});

it('takes nothing from an account being closed, and is emptied and counted with it', async () => {
  await as(null);
  await db.query('insert into public.closing values ($1)', [ALICE]);
  await as(ALICE);
  await expect(put(ALICE, 'theme', 'cosmic')).rejects.toThrow(/ACCOUNT_DELETING/);
  await as(null);
  const left = async () => (await db.query<{ n: number }>('select public.account_residual_data_count($1) as n', [ALICE])).rows[0].n;
  expect(await left()).toBe(3);
  await db.query('select public.purge_account_data($1)', [ALICE]);
  expect(await left()).toBe(0);
  expect(await rows()).toEqual([{ user_id: BOB, key: 'theme' }]);
});

it('changes the deletion lists by this one table only', () => {
  const lists = (sql: string) => [...sql.matchAll(/^\s+\['(\w+)', '(\w+)'.*\]/gm)].map((match) => match[0].trim());
  expect(lists(file('202612250006_user_synced_state.sql')).filter((entry) => !entry.includes('user_synced_state')))
    .toEqual(lists(file('202608310004_purge_account_data_overview_alerts.sql')));
});
