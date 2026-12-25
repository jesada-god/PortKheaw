-- ============================================================================
-- ONE SUMMARY OF A STOCK'S LATEST NEWS, WRITTEN ONCE, FOR EVERYBODY.
-- ============================================================================
--
-- STATUS: APPLIED
-- VERIFIED: 2026-12-25, by the owner running it in production, not read back; src/lib/news/brief.test.ts on a local Postgres (PGlite).
--
-- One row per ticker. The first signed-in reader to open the news tab has it
-- written; everybody after that reads the row, until a story it was not written
-- from arrives. Needs `202612240003_news_articles.sql`. It changes no existing
-- table. Undo with docs/operations/news-symbol-briefs-rollback.sql.
begin;

create table if not exists public.news_symbol_briefs (
  symbol text primary key check (symbol = upper(trim(symbol)) and char_length(symbol) between 1 and 32),
  -- The last good summary. Kept while a newer one is being written or has failed.
  brief jsonb,
  -- Every story and version of it that the summary was written from.
  story_keys text[] not null default '{}',
  generated_at timestamptz,
  claimed_at timestamptz,
  claim_token uuid,
  -- A one-way hash of the account that asked, only to bound what one account can spend.
  claimed_by text,
  -- Attempts since the last success. Counted when claimed, so a dead one counts.
  misses integer not null default 0 check (misses >= 0),
  model text,
  prompt_version text,
  input_tokens integer,
  output_tokens integer
);
create index if not exists news_symbol_briefs_claimed_by_idx
  on public.news_symbol_briefs (claimed_by, claimed_at);

alter table public.news_symbol_briefs enable row level security;
revoke all on public.news_symbol_briefs from public, anon, authenticated;
grant select, insert, update, delete on public.news_symbol_briefs to service_role;

-- Whether the caller should write the summary now. `state` is one of:
--   claimed  yes, with a token
--   current  the stored summary already covers every one of these stories
--   writing  somebody else is writing it
--   wait     too soon after the last one or after a failure
--   limit    this account, or the day, has no allowance left
-- The row lock makes readers take turns, so one of them gets the token.
create or replace function public.claim_news_symbol_brief(
  p_symbol text, p_story_keys text[], p_reader text,
  p_min_seconds integer, p_stale_seconds integer, p_retry_seconds integer,
  p_reader_limit integer, p_daily_limit integer
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  held public.news_symbol_briefs%rowtype;
  token uuid := gen_random_uuid();
begin
  insert into public.news_symbol_briefs (symbol) values (p_symbol) on conflict do nothing;
  select * into held from public.news_symbol_briefs where symbol = p_symbol for update;
  if held.brief is not null and p_story_keys <@ held.story_keys then
    return jsonb_build_object('state', 'current');
  end if;
  if held.claim_token is not null and held.claimed_at > now() - make_interval(secs => p_stale_seconds) then
    return jsonb_build_object('state', 'writing');
  end if;
  -- After a failure the wait doubles each time, up to eight times the first.
  if held.generated_at > now() - make_interval(secs => p_min_seconds)
    or (held.misses > 0 and held.claimed_at
      > now() - make_interval(secs => p_retry_seconds * (2 ^ least(held.misses - 1, 3))::integer))
  then return jsonb_build_object('state', 'wait'); end if;
  if (select count(*) from public.news_symbol_briefs b
      where b.claimed_by = p_reader and b.claimed_at > now() - interval '1 day') >= p_reader_limit
    or (public.reserve_news_quota('gemini-brief', p_daily_limit, 1))::integer = 0
  then return jsonb_build_object('state', 'limit'); end if;
  update public.news_symbol_briefs set
    claimed_at = now(), claim_token = token, claimed_by = p_reader, misses = held.misses + 1
  where symbol = p_symbol;
  return jsonb_build_object('state', 'claimed', 'token', token);
end;
$$;

-- Saved only by the claim that still holds the row.
create or replace function public.complete_news_symbol_brief(
  p_symbol text, p_token uuid, p_story_keys text[], p_brief jsonb,
  p_model text, p_prompt_version text, p_input_tokens integer, p_output_tokens integer
)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.news_symbol_briefs set
    brief = p_brief, story_keys = p_story_keys, generated_at = now(), claim_token = null, misses = 0,
    model = p_model, prompt_version = p_prompt_version,
    input_tokens = p_input_tokens, output_tokens = p_output_tokens
  where symbol = p_symbol and claim_token = p_token;
  return to_jsonb(found);
end;
$$;

create or replace function public.fail_news_symbol_brief(p_symbol text, p_token uuid)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.news_symbol_briefs set claim_token = null
  where symbol = p_symbol and claim_token = p_token;
  return to_jsonb(found);
end;
$$;

-- Null when this ticker has never had one.
create or replace function public.get_news_symbol_brief(p_symbol text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('brief', b.brief || jsonb_build_object('generated_at', b.generated_at), 'story_keys', b.story_keys)
  from public.news_symbol_briefs b where b.symbol = p_symbol and b.brief is not null;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'claim_news_symbol_brief(text, text[], text, integer, integer, integer, integer, integer)',
    'complete_news_symbol_brief(text, uuid, text[], jsonb, text, text, integer, integer)',
    'fail_news_symbol_brief(text, uuid)',
    'get_news_symbol_brief(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;

commit;
