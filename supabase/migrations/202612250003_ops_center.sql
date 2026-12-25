-- ============================================================================
-- THE OPERATIONS CENTRE: EVENTS, COUNTS, JOB RUNS, INCIDENTS AND TWO SWITCHES.
-- ============================================================================
--
-- STATUS: APPLIED
-- VERIFIED: 2026-12-25, by the owner in the production SQL editor, where a query showed events arriving.
--
-- The app works without this file; the console then says there is no data yet.
-- It changes one existing function, platform_readiness(), so that a failed
-- background run no longer reads as a healthy one.
--
-- To undo it: docs/operations/ops-center-rollback.sql.
--
-- What a row may hold: a service, a stage, an outcome, a duration, a fixed error
-- code, a redacted message and a few numbers. Never an account, a mailbox, an
-- address, a URL or a key. The app redacts; the checks below bound the shape.
begin;

create table if not exists public.ops_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  service text not null check (service in ('price', 'chart', 'options', 'news', 'gemini', 'pay', 'db', 'cron', 'web')),
  stage text not null check (stage ~ '^[a-z0-9-]{1,40}$'),
  status text not null check (status in ('ok', 'slow', 'failed', 'empty', 'skipped')),
  ms integer check (ms >= 0),
  code text check (code ~ '^[A-Za-z0-9_-]{1,60}$'),
  message text check (char_length(message) <= 200),
  provider text check (provider ~ '^[a-z0-9-]{1,40}$'),
  attempts smallint check (attempts between 0 and 100),
  trace text check (trace ~ '^[A-Za-z0-9-]{1,40}$'),
  build text check (build ~ '^[a-f0-9]{1,12}$'),
  meta jsonb not null default '{}'::jsonb check (jsonb_typeof(meta) = 'object' and pg_column_size(meta) <= 512)
);
create index if not exists ops_events_service_idx on public.ops_events (service, id desc);
create index if not exists ops_events_at_idx on public.ops_events (at);

-- Every call is counted here, including those whose detail row was not kept.
create table if not exists public.ops_minute (
  minute timestamptz not null,
  service text not null check (service in ('price', 'chart', 'options', 'news', 'gemini', 'pay', 'db', 'cron', 'web')),
  stage text not null check (stage ~ '^[a-z0-9-]{1,40}$'),
  ok integer not null default 0,
  slow integer not null default 0,
  failed integer not null default 0,
  empty integer not null default 0,
  skipped integer not null default 0,
  ms_total bigint not null default 0,
  ms_count integer not null default 0,
  primary key (minute, service, stage)
);

create table if not exists public.ops_job_runs (
  id bigint generated always as identity primary key,
  job text not null check (job in ('alerts', 'news', 'valuation', 'daily-snapshot')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  status text not null check (status in ('ok', 'partial', 'failed')),
  code text check (code ~ '^[A-Za-z0-9_-]{1,60}$'),
  trace text check (trace ~ '^[A-Za-z0-9-]{1,40}$')
);
create index if not exists ops_job_runs_job_idx on public.ops_job_runs (job, started_at desc);

create table if not exists public.ops_incidents (
  id bigint generated always as identity primary key,
  service text not null check (service in ('price', 'chart', 'options', 'news', 'gemini', 'pay', 'db', 'cron', 'web')),
  code text not null check (code ~ '^[A-Za-z0-9_-]{1,60}$'),
  level text not null check (level in ('slow', 'down')),
  headline text not null check (char_length(headline) between 1 and 120),
  build text check (build ~ '^[a-f0-9]{1,12}$'),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
-- One open incident a service, so two jobs checking at once cannot open two.
create unique index if not exists ops_incidents_open_key on public.ops_incidents (service) where closed_at is null;
create index if not exists ops_incidents_opened_idx on public.ops_incidents (opened_at desc);

create table if not exists public.ops_controls (
  singleton boolean primary key default true check (singleton),
  ai_paused_until timestamptz,
  cleaned_on date not null default current_date,
  updated_at timestamptz not null default now()
);
insert into public.ops_controls (singleton) values (true) on conflict do nothing;

-- One row a button press. The key comes from the page, so a double tap or a
-- retried request finds the first press and is answered with its result.
create table if not exists public.ops_actions (
  action_id uuid primary key,
  action text not null check (action in ('news.retry', 'ai.pause')),
  actor_user_id uuid not null,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.ops_events enable row level security;
alter table public.ops_minute enable row level security;
alter table public.ops_job_runs enable row level security;
alter table public.ops_incidents enable row level security;
alter table public.ops_controls enable row level security;
alter table public.ops_actions enable row level security;
revoke all on public.ops_events, public.ops_minute, public.ops_job_runs,
  public.ops_incidents, public.ops_controls, public.ops_actions from public, anon, authenticated;
grant select, insert, update, delete on public.ops_events, public.ops_minute, public.ops_job_runs,
  public.ops_incidents, public.ops_controls, public.ops_actions to service_role;
-- Read by the console for counts and times. Supabase grants this by default.
grant select on public.billing_webhook_events, public.billing_webhook_retries, public.alert_evaluation_runs to service_role;

-- ---------------------------------------------------------------------------
-- Age and row limits
-- ---------------------------------------------------------------------------
-- Successes 48 hours, everything else 14 days, minutes 7 days, runs 30 days,
-- closed incidents and presses 180 days. The row limits hold whatever the ages.
create or replace function public.ops_cleanup()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.ops_events where at < now() - interval '14 days'
    or (at < now() - interval '48 hours' and status in ('ok', 'skipped'));
  delete from public.ops_events where id <= (
    select id from public.ops_events order by id desc offset 120000 limit 1);
  delete from public.ops_minute where minute < now() - interval '7 days';
  delete from public.ops_minute where minute <= (
    select minute from public.ops_minute order by minute desc offset 200000 limit 1);
  delete from public.ops_job_runs where started_at < now() - interval '30 days';
  delete from public.ops_job_runs where id <= (
    select id from public.ops_job_runs order by id desc offset 20000 limit 1);
  delete from public.ops_incidents where closed_at < now() - interval '180 days';
  delete from public.ops_incidents where id <= (
    select id from public.ops_incidents order by id desc offset 5000 limit 1);
  delete from public.ops_actions where created_at < now() - interval '180 days';
end;
$$;

-- ---------------------------------------------------------------------------
-- Write
-- ---------------------------------------------------------------------------
-- One batch from one server. Counts are added, so batches from several servers
-- in the same minute sum up. Rows are ordered so that two batches cannot deadlock.
create or replace function public.ops_record(p_events jsonb, p_minutes jsonb, p_jobs jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  newest bigint;
  added integer;
begin
  if coalesce(jsonb_array_length(p_events), 0) > 200
    or coalesce(jsonb_array_length(p_minutes), 0) > 200
    or coalesce(jsonb_array_length(p_jobs), 0) > 10
  then
    raise exception 'OPS_BATCH_TOO_LARGE' using errcode = '22023';
  end if;

  insert into public.ops_minute as total (minute, service, stage, ok, slow, failed, empty, skipped, ms_total, ms_count)
    select date_trunc('minute', least(m.minute, now())), m.service, m.stage,
      sum(m.ok), sum(m.slow), sum(m.failed), sum(m.empty), sum(m.skipped), sum(m.ms_total), sum(m.ms_count)
    from jsonb_to_recordset(coalesce(p_minutes, '[]'::jsonb)) as m(
      minute timestamptz, service text, stage text, ok integer, slow integer, failed integer,
      empty integer, skipped integer, ms_total bigint, ms_count integer)
    group by 1, 2, 3
    order by 1, 2, 3
  on conflict (minute, service, stage) do update set
    ok = total.ok + excluded.ok, slow = total.slow + excluded.slow,
    failed = total.failed + excluded.failed, empty = total.empty + excluded.empty,
    skipped = total.skipped + excluded.skipped,
    ms_total = total.ms_total + excluded.ms_total, ms_count = total.ms_count + excluded.ms_count;

  with inserted as (
    insert into public.ops_events (at, service, stage, status, ms, code, message, provider, attempts, trace, build, meta)
      select least(e.at, now()), e.service, e.stage, e.status, e.ms, e.code, e.message, e.provider,
        e.attempts, e.trace, e.build, coalesce(e.meta, '{}'::jsonb)
      from jsonb_to_recordset(coalesce(p_events, '[]'::jsonb)) as e(
        at timestamptz, service text, stage text, status text, ms integer, code text, message text,
        provider text, attempts smallint, trace text, build text, meta jsonb)
      order by e.at
    returning id
  )
  select max(id), count(*) into newest, added from inserted;

  insert into public.ops_job_runs (job, started_at, finished_at, status, code, trace)
    select j.job, j.started_at, j.finished_at, j.status, j.code, j.trace
    from jsonb_to_recordset(coalesce(p_jobs, '[]'::jsonb)) as j(
      job text, started_at timestamptz, finished_at timestamptz, status text, code text, trace text);

  -- With the first batch of each day, and about once in 2,000 rows on a busy one.
  -- The background jobs write every few minutes, so this needs no schedule.
  update public.ops_controls set cleaned_on = current_date where singleton and cleaned_on < current_date;
  if found or (added > 0 and newest % 2000 < added) then perform public.ops_cleanup(); end if;
end;
$$;

-- What is wrong now, as [{service, code, level, headline, build}]. Opens what is
-- new, updates what is known and closes what is gone.
create or replace function public.ops_sync_incidents(p_open jsonb, p_measured text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- A service nobody could measure is neither fixed nor broken, so it is left alone.
  update public.ops_incidents as known set closed_at = now()
    where known.closed_at is null and known.service = any(p_measured)
      and not exists (select 1 from jsonb_array_elements(p_open) as o where o->>'service' = known.service);
  insert into public.ops_incidents as known (service, code, level, headline, build)
    select o->>'service', o->>'code', o->>'level', left(o->>'headline', 120), o->>'build'
    from jsonb_array_elements(p_open) as o
    order by 1
  on conflict (service) where closed_at is null do update set
    code = excluded.code, level = excluded.level, headline = excluded.headline;
end;
$$;

create or replace function public.ops_ai_paused_until()
returns timestamptz language sql stable security definer set search_path = '' as $$
  select ai_paused_until from public.ops_controls where singleton and ai_paused_until > now();
$$;

-- ---------------------------------------------------------------------------
-- Read
-- ---------------------------------------------------------------------------
create or replace function public.ops_event_view(e public.ops_events)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', e.id, 'at', e.at, 'service', e.service, 'stage', e.stage, 'status', e.status,
    'ms', e.ms, 'code', e.code, 'message', e.message, 'provider', e.provider, 'attempts', e.attempts,
    'trace', e.trace, 'build', e.build, 'meta', e.meta);
$$;

-- p_after null: a first look, with an hour of counts and the latest 40 events.
-- Otherwise only what is newer, and the counts of the last few minutes.
create or replace function public.ops_snapshot(p_after bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'last_id', coalesce((select max(id) from public.ops_events), 0),
    'events', (select coalesce(jsonb_agg(public.ops_event_view(e) order by e.id), '[]'::jsonb) from (
      select * from public.ops_events
      where (p_after is null or id > p_after) and at > now() - interval '1 hour'
      order by id desc limit case when p_after is null then 40 else 100 end) e),
    'minutes', (select coalesce(jsonb_agg(jsonb_build_object(
        'minute', extract(epoch from m.minute)::bigint / 60, 'service', m.service, 'stage', m.stage,
        'ok', m.ok, 'slow', m.slow, 'failed', m.failed, 'empty', m.empty, 'skipped', m.skipped,
        'ms_total', m.ms_total, 'ms_count', m.ms_count) order by m.minute, m.service, m.stage), '[]'::jsonb)
      from public.ops_minute m
      where m.minute > now() - case when p_after is null then interval '60 minutes' else interval '10 minutes' end),
    'recent', (select coalesce(jsonb_agg(public.ops_event_view(r) order by r.id desc), '[]'::jsonb)
      from unnest(array['price', 'chart', 'options', 'news', 'gemini', 'pay', 'db', 'cron', 'web']) as s(service)
      cross join lateral (
        select * from public.ops_events e
        where e.service = s.service and e.at > now() - case when s.service = 'news' then interval '3 hours' else interval '1 hour' end
        order by e.id desc limit case when s.service = 'news' then 60 else 20 end) r),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object(
        'job', j.job, 'started_at', j.started_at, 'finished_at', j.finished_at, 'status', j.status, 'code', j.code)
        order by j.started_at desc), '[]'::jsonb)
      from unnest(array['alerts', 'news', 'valuation', 'daily-snapshot']) as n(job)
      cross join lateral (
        select * from public.ops_job_runs r where r.job = n.job order by r.started_at desc limit 5) j),
    'incidents', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'service', i.service, 'code', i.code, 'level', i.level, 'headline', i.headline,
        'build', i.build, 'opened_at', i.opened_at, 'closed_at', i.closed_at) order by i.opened_at desc), '[]'::jsonb)
      from (select * from public.ops_incidents order by opened_at desc limit 20) i),
    'ai_paused_until', public.ops_ai_paused_until()
  );
$$;

create or replace function public.admin_ops_snapshot(p_after bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin((select auth.uid())) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return public.ops_snapshot(p_after);
end;
$$;

-- ---------------------------------------------------------------------------
-- The two buttons
-- ---------------------------------------------------------------------------
-- Puts at most 20 failed stories back in the queue. The next news round picks
-- them up; nothing is sent to the model here.
create or replace function public.admin_ops_retry_news(p_action_id uuid, p_request_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  moved integer;
  answer jsonb;
begin
  if not public.is_platform_admin(actor) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  insert into public.ops_actions (action_id, action, actor_user_id) values (p_action_id, 'news.retry', actor)
    on conflict do nothing;
  if not found then
    select result || '{"repeated": true}'::jsonb into answer from public.ops_actions
      where action_id = p_action_id and action = 'news.retry' and actor_user_id = actor;
    return coalesce(answer, '{"outcome": "conflict"}'::jsonb);
  end if;

  with chosen as (
    select id from public.news_articles where status = 'failed'
    order by published_at desc, id limit 20 for update skip locked
  )
  update public.news_articles as a set
    status = 'pending', attempts = 0, next_attempt_at = null, last_error = null,
    claim_token = null, processing_started_at = null, updated_at = now()
  from chosen where a.id = chosen.id and a.status = 'failed';
  get diagnostics moved = row_count;

  answer := jsonb_build_object('outcome', case when moved > 0 then 'queued' else 'nothing' end, 'count', moved);
  update public.ops_actions set result = answer where action_id = p_action_id;
  perform public.record_admin_audit_event(
    actor, 'ops.news.retried', 'news_queue', 'failed_stories',
    '{}'::jsonb, jsonb_build_object('count', moved), p_request_id);
  return answer;
end;
$$;

-- p_minutes 0 resumes. A pause always ends by itself.
create or replace function public.admin_ops_pause_ai(p_action_id uuid, p_minutes integer, p_request_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  before_until timestamptz;
  next_until timestamptz;
  answer jsonb;
begin
  if not public.is_platform_admin(actor) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_minutes is null or p_minutes not in (0, 60, 360, 1440) then
    return '{"outcome": "invalid"}'::jsonb;
  end if;
  insert into public.ops_actions (action_id, action, actor_user_id) values (p_action_id, 'ai.pause', actor)
    on conflict do nothing;
  if not found then
    select result || '{"repeated": true}'::jsonb into answer from public.ops_actions
      where action_id = p_action_id and action = 'ai.pause' and actor_user_id = actor;
    return coalesce(answer, '{"outcome": "conflict"}'::jsonb);
  end if;

  select ai_paused_until into before_until from public.ops_controls where singleton for update;
  next_until := case when p_minutes = 0 then null else now() + make_interval(mins => p_minutes) end;
  update public.ops_controls set ai_paused_until = next_until, updated_at = now() where singleton;

  answer := jsonb_build_object('outcome', case when p_minutes = 0 then 'resumed' else 'paused' end, 'until', next_until);
  update public.ops_actions set result = answer where action_id = p_action_id;
  perform public.record_admin_audit_event(
    actor, case when p_minutes = 0 then 'ops.ai.resumed' else 'ops.ai.paused' end, 'ops_controls', 'news_ai',
    jsonb_build_object('paused_until', before_until), jsonb_build_object('paused_until', next_until), p_request_id);
  return answer;
end;
$$;

-- ---------------------------------------------------------------------------
-- A failed run is not a healthy one
-- ---------------------------------------------------------------------------
create or replace function public.platform_readiness()
returns table (database_ready boolean, scheduler_status text)
language sql stable security definer set search_path = '' as $$
  select
    true,
    coalesce((
      select case
        when run.completed_at > now() - interval '45 minutes' then 'ok'
        when run.completed_at > now() - interval '3 hours' then 'lagging'
        else 'stale'
      end
      from public.alert_evaluation_runs as run
      where run.completed_at is not null and run.status in ('completed', 'partial')
      order by run.completed_at desc
      limit 1
    ), 'unknown')
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'ops_cleanup()', 'ops_record(jsonb, jsonb, jsonb)', 'ops_sync_incidents(jsonb, text[])',
    'ops_ai_paused_until()', 'ops_snapshot(bigint)', 'ops_event_view(public.ops_events)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;
revoke all on function public.admin_ops_snapshot(bigint) from public, anon;
revoke all on function public.admin_ops_retry_news(uuid, text) from public, anon;
revoke all on function public.admin_ops_pause_ai(uuid, integer, text) from public, anon;
grant execute on function public.admin_ops_snapshot(bigint) to authenticated;
grant execute on function public.admin_ops_retry_news(uuid, text) to authenticated;
grant execute on function public.admin_ops_pause_ai(uuid, integer, text) to authenticated;
revoke all on function public.platform_readiness() from public;
grant execute on function public.platform_readiness() to anon, authenticated;

commit;
