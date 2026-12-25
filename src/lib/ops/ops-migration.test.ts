import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEWS_MIGRATION, readMigration } from '@/src/test/news-db';
import { slotStart } from './history';
import { parseOpsSnapshot, parseOpsWeek } from './store';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const ADMIN = '00000000-0000-4000-8000-000000000001';
const READER = '00000000-0000-4000-8000-000000000002';
const FILE = '202612250003_ops_center.sql';
const ALERTS = '202612250004_ops_alerts.sql';
const rollback = (name: string) => readFileSync(resolve(process.cwd(), `docs/operations/${name}-rollback.sql`), 'utf8');

let db: PGlite;
const value = async <T = unknown>(sql: string, params: unknown[] = []) => (await db.query<{ value: T }>(sql, params)).rows[0]!.value;
const as = (user: string) => db.exec(`select set_config('test.uid', '${user}', false)`);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema auth; grant usage on schema auth to public;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function public.is_platform_admin(input_user_id uuid) returns boolean language sql stable security definer as $$ select coalesce(input_user_id = '${ADMIN}', false) $$;
    create table public.watchlist_items (user_id uuid, symbol text not null);
    create table public.portfolios (id uuid primary key, deleted_at timestamptz, archived_at timestamptz);
    create table public.portfolio_transactions (portfolio_id uuid, symbol text, underlying_symbol text);
    create table public.alert_evaluation_runs (status text, started_at timestamptz default now(), completed_at timestamptz);
    create table public.billing_webhook_events (id bigint); create table public.billing_webhook_retries (id uuid);
    create table public.audit (actor uuid, action text, after_summary jsonb);
    create function public.record_admin_audit_event(input_actor_user_id uuid, input_action text, input_target_type text, input_target_ref text, input_before jsonb, input_after jsonb, input_request_id text)
      returns void language sql security definer as $$ insert into public.audit values (input_actor_user_id, input_action, input_after) $$;
  `);
  await db.exec(readMigration(NEWS_MIGRATION));
  await db.exec(readMigration(FILE));
  // Replaying a migration must be harmless.
  for (const file of [FILE, ALERTS, ALERTS]) await db.exec(readMigration(file));
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec(`reset role; truncate public.ops_events, public.ops_minute, public.ops_job_runs, public.ops_incidents, public.ops_actions, public.audit, public.news_articles, public.alert_evaluation_runs cascade;
    update public.ops_controls set ai_paused_until = null;`);
  await as(ADMIN);
});

const minute = (ok: number) => JSON.stringify([{ minute: new Date().toISOString(), service: 'price', stage: 'quote', ok, slow: 0, failed: 1, empty: 0, skipped: 0, ms_total: 100, ms_count: 1 }]);
const event = (extra: object = {}) => ({ at: new Date().toISOString(), service: 'price', stage: 'quote', status: 'ok', ms: 90, meta: {}, ...extra });
const record = (events: object[] = [], minutes = '[]', jobs: object[] = []) =>
  db.query('select public.ops_record($1, $2, $3)', [JSON.stringify(events), minutes, JSON.stringify(jobs)]);
const story = (id: string, status: string) => db.query(
  `insert into public.news_articles (provider, provider_id, source, original_title, published_at, provider_updated_at, content_hash, source_depth, status, attempts)
   values ('alpaca', $1, 'x', 'x', now(), now(), repeat('a', 64), 'full', $2, 3)`, [id, status]);

describe('collecting', () => {
  it('adds up the counts of two servers in one minute', async () => {
    await record([], minute(3)); await record([], minute(4));
    expect((await db.query('select ok, failed from public.ops_minute')).rows).toEqual([{ ok: 7, failed: 2 }]);
  });
  it('returns everything first and only what is newer afterwards', async () => {
    await record([event(), event({ status: 'failed', code: 'timeout' })], minute(1), [{ job: 'news', started_at: new Date().toISOString(), finished_at: new Date().toISOString(), status: 'ok' }]);
    const first = parseOpsSnapshot(await value('select public.admin_ops_snapshot(null) as value'));
    expect(first).toMatchObject({ state: 'ready', jobs: [{ job: 'news' }] });
    expect(first.events).toHaveLength(2);
    expect(first.recent[0]).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(first.minutes).toHaveLength(1);
    await record([event()]);
    expect(parseOpsSnapshot(await value('select public.admin_ops_snapshot($1) as value', [first.lastId])).events).toHaveLength(1);
  });
  it('refuses a shape it does not know', async () => {
    await expect(record([event({ service: 'users' })])).rejects.toThrow();
    await expect(record([event({ stage: 'a@b.com' })])).rejects.toThrow();
    await expect(record(Array.from({ length: 201 }, () => event()))).rejects.toThrow('OPS_BATCH_TOO_LARGE');
  });
  it('forgets successes after two days, failures after fourteen, and keeps to its row limit', async () => {
    const old = (days: number, status: string) => db.query(`insert into public.ops_events (at, service, stage, status) values (now() - make_interval(days => $1), 'web', 'x', $2)`, [days, status]);
    await old(3, 'ok'); await old(3, 'failed'); await old(15, 'failed');
    await db.exec('select public.ops_cleanup()');
    expect(await value('select count(*)::int as value from public.ops_events')).toBe(1);
    await db.exec(`insert into public.ops_events (service, stage, status) select 'web', 'x', 'ok' from generate_series(1, 120500); select public.ops_cleanup();`);
    expect(await value('select count(*)::int as value from public.ops_events')).toBe(120_000);
  });
});

it('cleans up with the first batch of a new day', async () => {
  await db.exec(`insert into public.ops_events (at, service, stage, status) values (now() - interval '3 days', 'web', 'x', 'ok');
    update public.ops_controls set cleaned_on = current_date - 1`);
  await record([event()]);
  expect(await value('select count(*)::int as value from public.ops_events')).toBe(1);
});

describe('who may do what', () => {
  it('refuses a signed-in reader who is not an operator', async () => {
    await as(READER);
    await db.exec('set role authenticated');
    for (const call of ['admin_ops_snapshot(null)', 'admin_ops_history()', `admin_record_email_reveal('r')`, `admin_ops_retry_news('${READER}', 'r')`, `admin_ops_pause_ai('${READER}', 60, 'r')`]) {
      await expect(db.query(`select public.${call}`)).rejects.toThrow('ADMIN_REQUIRED');
    }
  });
  it('gives browser roles no table and no server function', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`reset role; set role ${role}`);
      for (const table of ['ops_events', 'ops_minute', 'ops_job_runs', 'ops_incidents', 'ops_controls', 'ops_actions']) {
        await expect(db.query(`select * from public.${table}`)).rejects.toThrow('permission denied');
      }
      for (const call of ['ops_snapshot(null)', 'ops_cleanup()', `ops_record('[]', '[]', '[]')`, 'ops_ai_paused_until()', 'ops_due_alerts()', 'ops_mark_alerted(1, false)', `ops_sync_incidents('[]', '{}')`]) {
        await expect(db.query(`select public.${call}`)).rejects.toThrow('permission denied');
      }
    }
  });
});

describe('the two buttons', () => {
  const PRESS = '11111111-1111-4111-8111-111111111111';
  it('requeues failed stories once, however many times it is pressed', async () => {
    await story('1', 'failed'); await story('2', 'done');
    const press = () => value('select public.admin_ops_retry_news($1, $2) as value', [PRESS, 'req']);
    expect(await press()).toEqual({ outcome: 'queued', count: 1 });
    await db.exec(`update public.news_articles set status = 'failed' where provider_id = '1'`);
    expect(await press()).toEqual({ outcome: 'queued', count: 1, repeated: true });
    expect(await value(`select status as value from public.news_articles where provider_id = '1'`)).toBe('failed');
    expect((await db.query('select actor, action, after_summary from public.audit')).rows)
      .toEqual([{ actor: ADMIN, action: 'ops.news.retried', after_summary: { count: 1 } }]);
  });
  it('requeues at most twenty', async () => {
    for (let index = 0; index < 25; index += 1) await story(`s${index}`, 'failed');
    expect(await value('select public.admin_ops_retry_news($1, $2) as value', [PRESS, 'req'])).toMatchObject({ count: 20 });
  });
  it('pauses for a while, resumes, and refuses any other length', async () => {
    const pause = (id: string, minutes: number) => value<{ outcome: string }>('select public.admin_ops_pause_ai($1, $2, $3) as value', [id, minutes, 'req']);
    expect((await pause(PRESS, 60)).outcome).toBe('paused');
    expect(await value('select public.ops_ai_paused_until() as value')).not.toBeNull();
    expect((await pause('22222222-2222-4222-8222-222222222222', 0)).outcome).toBe('resumed');
    // The first press again must not pause it again.
    expect(await pause(PRESS, 60)).toMatchObject({ repeated: true });
    expect(await value('select public.ops_ai_paused_until() as value')).toBeNull();
    expect((await pause('33333333-3333-4333-8333-333333333333', 7)).outcome).toBe('invalid');
    expect(await value('select count(*)::int as value from public.audit')).toBe(2);
  });
  it('undoes the change when the audit row cannot be written', async () => {
    await story('1', 'failed');
    await db.exec('alter table public.audit add constraint broken check (false) not valid');
    await expect(value('select public.admin_ops_retry_news($1, $2) as value', [PRESS, 'req'])).rejects.toThrow();
    await db.exec('alter table public.audit drop constraint broken');
    expect(await value('select status as value from public.news_articles')).toBe('failed');
    expect(await value('select count(*)::int as value from public.ops_actions')).toBe(0);
  });
});

describe('incidents', () => {
  const sync = (open: object[], measured: string[]) => db.query('select public.ops_sync_incidents($1, $2)', [JSON.stringify(open), measured]);
  const open = { service: 'news', code: 'empty', level: 'down', headline: 'ตอบมาแต่ไม่มีข่าว' };
  it('opens one, keeps it while unmeasured, and closes it once measured healthy', async () => {
    await sync([open], ['news']); await sync([{ ...open, level: 'slow' }], ['news']); await sync([], []);
    expect((await db.query('select level, closed_at from public.ops_incidents')).rows).toEqual([{ level: 'slow', closed_at: null }]);
    await sync([], ['news']);
    expect(await value('select count(*)::int as value from public.ops_incidents where closed_at is not null')).toBe(1);
  });
});

describe('when it broke and who was told', () => {
  const sync = (open: object[]) => db.query('select public.ops_sync_incidents($1, $2)', [JSON.stringify(open), ['price']]);
  const down = (extra: object = {}) => ({ service: 'price', code: 'timeout', level: 'down', headline: 'x', ...extra });
  const due = async () => (await value<Array<{ id: number; closed_at: string | null }>>('select public.ops_due_alerts() as value'));
  const mark = async (recovered: boolean) => { for (const row of await due()) await db.query('select public.ops_mark_alerted($1, $2)', [row.id, recovered]); };
  const age = () => value<number>('select round(extract(epoch from now() - opened_at) / 60)::int as value from public.ops_incidents order by id desc limit 1');
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  it('starts at the first failure, never in the future or before the last recovery', async () => {
    await sync([down({ opened_at: minutesAgo(12) })]);
    expect(await age()).toBe(12);
    // A later check does not move it.
    await sync([down({ opened_at: minutesAgo(3) })]);
    expect(await age()).toBe(12);
    await sync([]);
    await sync([down({ opened_at: minutesAgo(12) })]);
    expect(await age()).toBe(0);
    await db.exec('truncate public.ops_incidents');
    await sync([down({ opened_at: minutesAgo(-60) })]);
    expect(await age()).toBe(0);
    await db.exec('truncate public.ops_incidents');
    await sync([down()]);
    expect(await age()).toBe(0);
  });
  it('announces a failure once and its recovery once', async () => {
    await sync([down({ level: 'slow' })]);
    expect(await due()).toEqual([]);
    await sync([down()]);
    expect(await due()).toMatchObject([{ closed_at: null }]);
    await mark(false); await sync([down()]);
    expect(await due()).toEqual([]);
    await sync([]);
    expect(await due()).toHaveLength(1);
    await mark(true);
    expect(await due()).toEqual([]);
  });
  it('says nothing of a recovery nobody heard break', async () => {
    await sync([down()]); await sync([]);
    expect(await due()).toEqual([]);
  });
  it('waits half an hour before announcing the same service again', async () => {
    await sync([down()]); await mark(false); await sync([]); await mark(true);
    await sync([down()]);
    expect(await due()).toEqual([]);
    await db.exec(`update public.ops_incidents set alerted_at = alerted_at - interval '31 minutes' where alerted_at is not null`);
    expect(await due()).toHaveLength(1);
  });
});

describe('the last seven days', () => {
  it('adds the counts up by quarter of a day in Bangkok', async () => {
    const at = (slotsAgo: number, stage: string, ok: number, failed: number) => db.query(
      `insert into public.ops_minute (minute, service, stage, ok, failed, ms_total, ms_count)
       select to_timestamp((floor((extract(epoch from now()) + 25200) / 21600) - $1::int) * 21600 - 25200), 'price', $2, $3, $4, 100, 1`, [slotsAgo, stage, ok, failed]);
    await at(0, 'quote', 5, 1); await at(0, 'quote-fallback', 2, 0); await at(0, 'browser', 0, 9); await at(0, 'page-load', 9, 0);
    await at(27, 'quote', 1, 0); await at(28, 'quote', 1, 0);
    const week = parseOpsWeek(await value('select public.admin_ops_history() as value'))!;
    expect(week.rows).toEqual([
      { slot: week.slot - 27, service: 'price', passed: 1, failed: 0, empty: 0, msTotal: 100, msCount: 1 },
      { slot: week.slot, service: 'price', passed: 7, failed: 1, empty: 0, msTotal: 200, msCount: 2 },
    ]);
    expect(slotStart(week.slot)).toBeLessThanOrEqual(Date.now());
    expect(slotStart(week.slot + 1)).toBeGreaterThan(Date.now());
    expect([0, 6, 12, 18]).toContain((new Date(slotStart(week.slot)).getUTCHours() + 7) % 24);
  });
});

it('writes down that an operator looked at whole addresses, and no address', async () => {
  await db.query(`select public.admin_record_email_reveal('req')`);
  expect((await db.query('select actor, action, after_summary from public.audit')).rows).toEqual([{ actor: ADMIN, action: 'accounts.email.revealed', after_summary: {} }]);
});

it('no longer calls the scheduler healthy after a failed run', async () => {
  await db.exec(`insert into public.alert_evaluation_runs values ('failed', now(), now())`);
  expect(await value('select scheduler_status as value from public.platform_readiness()')).toBe('unknown');
  await db.exec(`insert into public.alert_evaluation_runs values ('completed', now(), now())`);
  expect(await value('select scheduler_status as value from public.platform_readiness()')).toBe('ok');
});

it('can be undone and applied again', async () => {
  await db.exec(rollback('ops-alerts'));
  await db.exec(`select public.ops_sync_incidents('[{"service":"price","code":"timeout","level":"down","headline":"x","opened_at":"2026-12-01T00:00:00Z"}]', '{price}')`);
  expect(await value('select count(*)::int as value from public.ops_incidents')).toBe(1);
  await db.exec(readMigration(ALERTS));
  await db.exec(rollback('ops-center'));
  expect(await value(`select count(*)::int as value from pg_class where relname like 'ops\\_%' and relkind = 'r'`)).toBe(0);
  expect(await value(`select count(*)::int as value from pg_proc where proname ~ '^(admin_)?ops_'`)).toBe(0);
  await db.exec(readMigration(FILE));
  await db.exec(readMigration(ALERTS));
  expect(await value('select count(*)::int as value from public.ops_controls')).toBe(1);
});
