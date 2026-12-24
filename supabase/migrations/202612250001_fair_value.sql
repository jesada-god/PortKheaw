-- ============================================================================
-- FAIR VALUE IS WORKED OUT ONCE A DAY, BY A JOB, FOR EVERYBODY.
-- ============================================================================
--
-- STATUS: NOT YET APPLIED
-- VERIFIED: 2026-12-24, by reading the file on a local Postgres in the test suite.
-- QUEUE: 202612250001, 202612250002
--
-- `/api/cron/valuation` is the only caller of SEC, the bond-yield source and the
-- price history for this feature. A stock page reads one row through
-- `valuation_view` and never waits for any of them.
--
-- Every access is a function for the service role; a browser role can do nothing.
-- Additive and re-runnable. It changes no existing table, and schedules nothing.
begin;

create table if not exists public.valuation_companies (
  symbol text primary key check (symbol = upper(trim(symbol)) and symbol ~ '^[A-Z0-9][A-Z0-9-]{0,31}$'),
  cik text,
  sic text,
  name text,
  -- In the peer universe the app ships with; otherwise asked for by a reader.
  in_universe boolean not null default false,
  -- What the model reads from the accounts, already parsed. Null until first read.
  digest jsonb,
  digest_version text,
  digest_at timestamptz,
  accession text,
  -- Price basis of the last valuation, to notice a split the digest predates.
  basis jsonb,
  checked_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

-- The latest answer for each company. A failed run never touches it.
create table if not exists public.valuations (
  symbol text primary key references public.valuation_companies(symbol) on delete cascade,
  as_of date not null,
  status text not null check (status in ('available', 'unavailable')),
  fair_value numeric check (fair_value > 0),
  model_version text not null,
  -- Methods, weights, assumptions, reasons and statement dates.
  result jsonb not null,
  computed_at timestamptz not null default now(),
  check ((status = 'available') = (fair_value is not null))
);

-- One compact row per company per trading day.
create table if not exists public.valuation_history (
  symbol text not null references public.valuation_companies(symbol) on delete cascade,
  as_of date not null,
  status text not null check (status in ('available', 'unavailable')),
  fair_value numeric,
  price numeric,
  model_version text not null,
  detail jsonb not null,
  computed_at timestamptz not null default now(),
  primary key (symbol, as_of)
);

create table if not exists public.valuation_state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.valuation_companies enable row level security;
alter table public.valuations enable row level security;
alter table public.valuation_history enable row level security;
alter table public.valuation_state enable row level security;
revoke all on public.valuation_companies, public.valuations, public.valuation_history, public.valuation_state
  from public, anon, authenticated;
grant select, insert, update, delete on public.valuation_companies, public.valuations, public.valuation_history, public.valuation_state
  to service_role;

-- p_items: [{symbol, cik, sic, name}]
create or replace function public.valuation_sync_universe(p_items jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if jsonb_array_length(p_items) = 0 then raise exception 'Empty universe'; end if;
  insert into public.valuation_companies (symbol, cik, sic, name, in_universe)
    select i.symbol, i.cik, i.sic, i.name, true
    from jsonb_to_recordset(p_items) as i(symbol text, cik text, sic text, name text)
  on conflict (symbol) do update set cik = excluded.cik, sic = excluded.sic, name = excluded.name, in_universe = true;
  update public.valuation_companies c set in_universe = false
    where c.in_universe and not exists (
      select 1 from jsonb_to_recordset(p_items) as i(symbol text) where i.symbol = c.symbol);
  return to_jsonb((select count(*) from public.valuation_companies where in_universe));
end;
$$;

-- A reader opened a stock nobody valued. Only a listed share is queued, and the
-- queue is bounded, so the page cannot be used to fill the table.
create or replace function public.valuation_request(p_symbol text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  kind text;
begin
  select i.asset_type into kind from public.market_instruments i
    where i.symbol in (p_symbol, replace(p_symbol, '-', '.')) and i.status = 'active' limit 1;
  if kind is null then return to_jsonb('unknown'::text); end if;
  if kind <> 'Stock' then return to_jsonb('fund'::text); end if;
  if (select count(*) from public.valuation_companies where not in_universe) < 3000 then
    insert into public.valuation_companies (symbol) values (p_symbol) on conflict (symbol) do nothing;
  end if;
  return to_jsonb('queued'::text);
end;
$$;

-- Never read first, then whoever was checked longest ago.
create or replace function public.valuation_due(p_version text, p_checked_before timestamptz, p_limit integer)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from (
    select c.symbol, c.cik, c.sic, c.accession, (c.digest_version is distinct from p_version) as reread
    from public.valuation_companies c
    where (c.next_attempt_at is null or c.next_attempt_at <= now())
      and (c.checked_at is null or c.checked_at < p_checked_before or c.digest_version is distinct from p_version)
    order by (c.digest is null) desc, (c.digest is null and not c.in_universe) desc, c.checked_at nulls first, c.symbol
    limit greatest(0, least(p_limit, 500))
  ) d;
$$;

-- `digest` null in p_company: the accounts have not changed, only the check is noted.
create or replace function public.valuation_save_company(p_company jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.valuation_companies c set
    cik = coalesce(p_company->>'cik', c.cik),
    sic = coalesce(p_company->>'sic', c.sic),
    name = coalesce(p_company->>'name', c.name),
    accession = coalesce(p_company->>'accession', c.accession),
    digest = case when jsonb_typeof(p_company->'digest') = 'object' then p_company->'digest' else c.digest end,
    digest_version = case when jsonb_typeof(p_company->'digest') = 'object' then p_company->>'digest_version' else c.digest_version end,
    digest_at = case when jsonb_typeof(p_company->'digest') = 'object' then now() else c.digest_at end,
    checked_at = now(), attempts = 0, next_attempt_at = null, last_error = null
  where c.symbol = p_company->>'symbol';
  return to_jsonb(found);
end;
$$;

-- Ten minutes, then twenty, up to a day. The digest and the last value stay.
create or replace function public.valuation_fail_company(p_symbol text, p_error text)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.valuation_companies c set
    attempts = c.attempts + 1, last_error = left(p_error, 300),
    next_attempt_at = now() + least(interval '1 day', interval '10 minutes' * power(2, least(c.attempts, 8)))
  where c.symbol = p_symbol;
  return to_jsonb(found);
end;
$$;

create or replace function public.valuation_companies_page(p_after text, p_limit integer)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(d) order by d.symbol), '[]'::jsonb) from (
    select c.symbol, c.cik, c.sic, c.in_universe, c.digest, c.digest_at, c.basis, v.as_of, v.computed_at
    from public.valuation_companies c left join public.valuations v on v.symbol = c.symbol
    where c.digest is not null and c.symbol > p_after
    order by c.symbol limit greatest(1, least(p_limit, 500))
  ) d;
$$;

-- p_items: [{symbol, as_of, status, fair_value, price, model_version, result, detail, basis, reread}]
create or replace function public.valuation_save_results(p_items jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  saved integer;
begin
  create temporary table if not exists pg_temp.valuation_batch (
    symbol text, as_of date, status text, fair_value numeric, price numeric, model_version text,
    result jsonb, detail jsonb, basis jsonb, reread boolean
  ) on commit drop;
  truncate pg_temp.valuation_batch;
  insert into pg_temp.valuation_batch
    select i.* from jsonb_to_recordset(p_items) as i(
      symbol text, as_of date, status text, fair_value numeric, price numeric, model_version text,
      result jsonb, detail jsonb, basis jsonb, reread boolean)
    where exists (select 1 from public.valuation_companies c where c.symbol = i.symbol);
  insert into public.valuations as v (symbol, as_of, status, fair_value, model_version, result)
    select b.symbol, b.as_of, b.status, b.fair_value, b.model_version, b.result from pg_temp.valuation_batch b
  on conflict (symbol) do update set as_of = excluded.as_of, status = excluded.status, fair_value = excluded.fair_value,
    model_version = excluded.model_version, result = excluded.result, computed_at = now()
  -- A late run for an earlier day must not replace a newer answer.
  where v.as_of <= excluded.as_of;
  get diagnostics saved = row_count;
  insert into public.valuation_history (symbol, as_of, status, fair_value, price, model_version, detail)
    select b.symbol, b.as_of, b.status, b.fair_value, b.price, b.model_version, b.detail from pg_temp.valuation_batch b
  on conflict (symbol, as_of) do update set status = excluded.status, fair_value = excluded.fair_value, price = excluded.price,
    model_version = excluded.model_version, detail = excluded.detail, computed_at = now();
  update public.valuation_companies c set basis = coalesce(b.basis, c.basis),
    digest_version = case when b.reread then null else c.digest_version end
  from pg_temp.valuation_batch b where b.symbol = c.symbol;
  return to_jsonb(saved);
end;
$$;

create or replace function public.valuation_view(p_symbol text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('result', v.result, 'computed_at', v.computed_at)
  from public.valuation_companies c left join public.valuations v on v.symbol = c.symbol
  where c.symbol = p_symbol;
$$;

create or replace function public.valuation_get_state(p_key text)
returns jsonb language sql stable set search_path = '' as $$
  select value from public.valuation_state where key = p_key;
$$;

create or replace function public.valuation_set_state(p_key text, p_value jsonb)
returns jsonb language sql set search_path = '' as $$
  insert into public.valuation_state (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value, updated_at = now()
  returning value;
$$;

do $$
declare
  name text;
begin
  foreach name in array array[
    'valuation_sync_universe(jsonb)', 'valuation_request(text)', 'valuation_due(text, timestamptz, integer)',
    'valuation_save_company(jsonb)', 'valuation_fail_company(text, text)', 'valuation_companies_page(text, integer)',
    'valuation_save_results(jsonb)', 'valuation_view(text)', 'valuation_get_state(text)', 'valuation_set_state(text, jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', name);
    execute format('grant execute on function public.%s to service_role', name);
  end loop;
end;
$$;

commit;
