-- ============================================================================
-- ONE OVERVIEW OF THE MARKET'S NEWS, WRITTEN BY THE NEWS JOB, FOR EVERYBODY.
-- ============================================================================
--
-- STATUS: APPLIED
-- VERIFIED: 2026-12-24, by the owner running it in production, not read back; src/lib/news/ingest/overview.test.ts on a local Postgres (PGlite).
--
-- One row. The news job rewrites it when the stories behind it change, at most
-- once an hour; pages read it. Needs `202612240003_news_articles.sql`, whose
-- daily Gemini allowance it shares. It changes no existing table.
begin;

create table if not exists public.news_market_overview (
  only_row boolean primary key default true check (only_row),
  overview jsonb,
  -- Which stories the stored overview was written from.
  fingerprint text,
  generated_at timestamptz,
  claimed_at timestamptz,
  claim_token uuid
);
alter table public.news_market_overview enable row level security;
revoke all on public.news_market_overview from public, anon, authenticated;
grant select, insert, update, delete on public.news_market_overview to service_role;

-- A token when the caller should write a new overview now, otherwise null. The
-- row lock makes two runs take turns, so only one of them gets a token.
create or replace function public.claim_news_market_overview(
  p_fingerprint text, p_min_seconds integer, p_retry_seconds integer, p_daily_limit integer
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  held public.news_market_overview%rowtype;
  token uuid := gen_random_uuid();
begin
  insert into public.news_market_overview (only_row) values (true) on conflict do nothing;
  select * into held from public.news_market_overview for update;
  if held.fingerprint = p_fingerprint
    or held.generated_at > now() - make_interval(secs => p_min_seconds)
    or held.claimed_at > now() - make_interval(secs => p_retry_seconds)
  then return null; end if;
  if (public.reserve_news_quota('gemini', p_daily_limit, 1))::integer = 0 then return null; end if;
  update public.news_market_overview set claimed_at = now(), claim_token = token where only_row;
  return to_jsonb(token);
end;
$$;

create or replace function public.complete_news_market_overview(p_token uuid, p_fingerprint text, p_overview jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.news_market_overview set
    overview = p_overview, fingerprint = p_fingerprint, generated_at = now(),
    claimed_at = null, claim_token = null
  where only_row and claim_token = p_token;
  return to_jsonb(found);
end;
$$;

create or replace function public.get_news_market_overview()
returns jsonb language sql stable set search_path = '' as $$
  select o.overview || jsonb_build_object('generated_at', o.generated_at)
  from public.news_market_overview o where o.overview is not null;
$$;

revoke all on function public.claim_news_market_overview(text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.complete_news_market_overview(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.get_news_market_overview() from public, anon, authenticated;
grant execute on function public.claim_news_market_overview(text, integer, integer, integer) to service_role;
grant execute on function public.complete_news_market_overview(uuid, text, jsonb) to service_role;
grant execute on function public.get_news_market_overview() to service_role;

commit;
