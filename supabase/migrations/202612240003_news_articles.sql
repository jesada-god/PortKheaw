-- ============================================================================
-- NEWS IS FETCHED AND SUMMARISED ONCE, BY A JOB, FOR EVERYBODY.
-- ============================================================================
--
-- STATUS: NOT YET APPLIED
-- VERIFIED: 2026-12-23, by src/lib/news/ingest/ingest.test.ts on a local Postgres (PGlite) only.
--
-- Before this, opening a page called the news provider and could call Gemini.
-- Now `/api/cron/news` is the only caller of either, and every page reads rows.
--
-- WHY EVERY ACCESS IS A FUNCTION
-- The claim, the quota and the "did the text change" decision each have to be
-- one atomic step, so they live here. The readers are functions too, so that
-- `original_content` never leaves the database for a page: no function that
-- serves a page returns it, and no browser role can select it.
--
-- Additive and re-runnable. It changes no existing table.
begin;

create table if not exists public.news_articles (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('alpaca', 'newsapi')),
  provider_id text not null check (char_length(provider_id) between 1 and 200),
  -- The link as the provider gave it. Null is normal: Alpaca documents it so.
  url text,
  -- The link without tracking parameters, used only to recognise a repeat.
  url_key text,
  source text not null check (char_length(trim(source)) > 0),
  original_title text not null check (char_length(trim(original_title)) > 0),
  -- Plain text. HTML is removed before it gets here.
  original_content text not null default '',
  image_url text,
  published_at timestamptz not null,
  provider_updated_at timestamptz not null,
  -- sha256 of headline + text. The only thing that decides a re-summary.
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  -- Decided by our code from the text, never by the model.
  source_depth text not null check (source_depth in ('full', 'limited')),
  is_market boolean not null default false,
  -- The last good summary. Kept while a newer one is pending or has failed.
  summary jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'done', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  processing_started_at timestamptz,
  claim_token uuid,
  last_error text,
  model text,
  prompt_version text,
  input_tokens integer,
  output_tokens integer,
  summarized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint news_articles_provider_id_unique unique (provider, provider_id)
);

create unique index if not exists news_articles_url_key_unique
  on public.news_articles (url_key) where url_key is not null;
create index if not exists news_articles_market_latest_idx
  on public.news_articles (published_at desc) where is_market;
create index if not exists news_articles_queue_idx
  on public.news_articles (published_at desc) where status in ('pending', 'processing');

-- One story, many tickers, one summary.
create table if not exists public.news_article_symbols (
  article_id uuid not null references public.news_articles(id) on delete cascade,
  symbol text not null check (symbol = upper(trim(symbol)) and char_length(symbol) between 1 and 32),
  primary key (article_id, symbol)
);
create index if not exists news_article_symbols_symbol_idx
  on public.news_article_symbols (symbol, article_id);

-- How far each query has been read: scope is 'market' or 'symbol:NVDA'.
create table if not exists public.news_ingest_state (
  provider text not null,
  scope text not null,
  last_success_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (provider, scope)
);

-- Requests spent per UTC day: bucket is 'gemini' or 'newsapi'.
create table if not exists public.news_quota_usage (
  bucket text not null,
  day date not null,
  used integer not null default 0 check (used >= 0),
  primary key (bucket, day)
);

-- RLS on with no policy, and no grant: a browser role can do nothing here.
alter table public.news_articles enable row level security;
alter table public.news_article_symbols enable row level security;
alter table public.news_ingest_state enable row level security;
alter table public.news_quota_usage enable row level security;
revoke all on public.news_articles, public.news_article_symbols,
  public.news_ingest_state, public.news_quota_usage from public, anon, authenticated;
grant select, insert, update, delete on public.news_articles, public.news_article_symbols,
  public.news_ingest_state, public.news_quota_usage to service_role;

-- ---------------------------------------------------------------------------
-- Quota
-- ---------------------------------------------------------------------------
-- Takes up to p_amount from today's allowance and says how many it got. The row
-- lock taken by the upsert is what makes two callers unable to share the last one.
create or replace function public.reserve_news_quota(p_bucket text, p_limit integer, p_amount integer)
returns jsonb language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'utc')::date;
  already integer;
  granted integer;
begin
  insert into public.news_quota_usage (bucket, day) values (p_bucket, today)
    on conflict (bucket, day) do nothing;
  select used into already from public.news_quota_usage
    where bucket = p_bucket and day = today for update;
  granted := greatest(0, least(coalesce(p_amount, 0), coalesce(p_limit, 0) - already));
  update public.news_quota_usage set used = already + granted
    where bucket = p_bucket and day = today;
  return to_jsonb(granted);
end;
$$;

-- ---------------------------------------------------------------------------
-- Store
-- ---------------------------------------------------------------------------
-- An item is: provider, provider_id, url, url_key, source, title, content,
-- image_url, published_at, updated_at, content_hash, source_depth, is_market,
-- symbols[], create. `create = false` refreshes a story already stored and
-- ignores one that is not.
create or replace function public.upsert_news_articles(p_items jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  item jsonb;
  found_row public.news_articles%rowtype;
  target uuid;
  n_new integer := 0;
  n_changed integer := 0;
begin
  -- Locked in one order everywhere, so overlapping runs cannot deadlock.
  for item in
    select value from jsonb_array_elements(p_items)
    order by value->>'provider', value->>'provider_id'
  loop
    target := null;
    select * into found_row from public.news_articles a
      where a.provider = item->>'provider' and a.provider_id = item->>'provider_id'
      for update;
    if not found and item->>'url_key' is not null then
      select * into found_row from public.news_articles a
        where a.url_key = item->>'url_key' for update;
    end if;

    if not found then
      continue when not coalesce((item->>'create')::boolean, true);
      insert into public.news_articles (
        provider, provider_id, url, url_key, source, original_title, original_content,
        image_url, published_at, provider_updated_at, content_hash, source_depth, is_market
      ) values (
        item->>'provider', item->>'provider_id', item->>'url', item->>'url_key',
        item->>'source', item->>'title', coalesce(item->>'content', ''),
        item->>'image_url', (item->>'published_at')::timestamptz,
        (item->>'updated_at')::timestamptz, item->>'content_hash',
        item->>'source_depth', coalesce((item->>'is_market')::boolean, false)
      ) on conflict do nothing returning id into target;
      if target is not null then
        n_new := n_new + 1;
      else
        -- Another run stored it between the select and the insert.
        select id into target from public.news_articles a
          where (a.provider = item->>'provider' and a.provider_id = item->>'provider_id')
             or a.url_key = item->>'url_key'
          limit 1;
      end if;
    else
      target := found_row.id;
      if found_row.provider = item->>'provider'
        and found_row.provider_id = item->>'provider_id'
        and (item->>'updated_at')::timestamptz >= found_row.provider_updated_at
        and found_row.content_hash <> item->>'content_hash'
      then
        -- New text. The old summary stays on the row until a new one replaces it.
        update public.news_articles set
          original_title = item->>'title',
          original_content = coalesce(item->>'content', ''),
          image_url = coalesce(item->>'image_url', image_url),
          source_depth = item->>'source_depth',
          content_hash = item->>'content_hash',
          provider_updated_at = (item->>'updated_at')::timestamptz,
          is_market = is_market or coalesce((item->>'is_market')::boolean, false),
          status = 'pending', attempts = 0, next_attempt_at = null,
          processing_started_at = null, claim_token = null, last_error = null,
          updated_at = now()
        where id = target;
        n_changed := n_changed + 1;
      else
        -- Same text, or the same link under another id: remember that it was
        -- seen and which list it belongs to. Status is not touched.
        update public.news_articles set
          is_market = is_market or coalesce((item->>'is_market')::boolean, false),
          provider_updated_at = case
            when found_row.provider = item->>'provider' and found_row.provider_id = item->>'provider_id'
            then greatest(provider_updated_at, (item->>'updated_at')::timestamptz)
            else provider_updated_at end
        where id = target;
      end if;
    end if;

    if target is not null then
      insert into public.news_article_symbols (article_id, symbol)
        select target, s from jsonb_array_elements_text(coalesce(item->'symbols', '[]'::jsonb)) as s
        on conflict do nothing;
    end if;
  end loop;
  return jsonb_build_object('created', n_new, 'changed', n_changed);
end;
$$;

-- ---------------------------------------------------------------------------
-- Queue
-- ---------------------------------------------------------------------------
-- Hands out up to p_market + p_stock stories, newest first, an unused share
-- going to the other side, and charges the day's Gemini allowance in the same
-- transaction. The advisory lock makes claims take turns, so no story can be
-- handed to two runs.
create or replace function public.claim_news_articles(
  p_market integer, p_stock integer, p_daily_limit integer,
  p_stale_seconds integer, p_max_attempts integer
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  stale_before timestamptz := now() - make_interval(secs => p_stale_seconds);
  total integer := greatest(0, p_market) + greatest(0, p_stock);
  picked uuid[];
  granted integer;
  result jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('public.claim_news_articles'));

  -- A run that died holding its last permitted attempt.
  update public.news_articles set
    status = 'failed', claim_token = null, processing_started_at = null,
    last_error = 'processing timed out', updated_at = now()
  where status = 'processing' and processing_started_at < stale_before
    and attempts >= p_max_attempts;

  with ready as (
    select id, is_market, published_at,
      row_number() over (partition by is_market order by published_at desc, id) as place
    from public.news_articles
    where (status = 'pending' and (next_attempt_at is null or next_attempt_at <= now()))
       or (status = 'processing' and processing_started_at < stale_before)
  )
  select array_agg(id) into picked from (
    select id from ready
    order by (place <= case when is_market then p_market else p_stock end) desc,
      published_at desc, id
    limit total
  ) chosen;
  if picked is null then return '[]'::jsonb; end if;

  granted := (public.reserve_news_quota('gemini', p_daily_limit, cardinality(picked)))::integer;
  if granted = 0 then return '[]'::jsonb; end if;

  with taken as (
    update public.news_articles a set
      status = 'processing', attempts = a.attempts + 1, processing_started_at = now(),
      claim_token = gen_random_uuid(), next_attempt_at = null, updated_at = now()
    where a.id = any(picked[1:granted])
      and (a.status = 'pending'
        or (a.status = 'processing' and a.processing_started_at < stale_before))
    returning a.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'claim_token', t.claim_token, 'title', t.original_title,
    'content', t.original_content, 'source', t.source, 'published_at', t.published_at,
    'source_depth', t.source_depth, 'attempts', t.attempts,
    'symbols', (select coalesce(jsonb_agg(s.symbol order by s.symbol), '[]'::jsonb)
      from public.news_article_symbols s where s.article_id = t.id)
  ) order by t.published_at desc, t.id), '[]'::jsonb) into result from taken t;
  return result;
end;
$$;

-- Saved only by the run that still holds the claim. If the text changed while
-- the model was writing, the claim is gone and the old answer is refused.
create or replace function public.complete_news_article(
  p_id uuid, p_token uuid, p_summary jsonb, p_model text, p_prompt_version text,
  p_input_tokens integer, p_output_tokens integer
)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.news_articles set
    summary = p_summary, status = 'done', model = p_model, prompt_version = p_prompt_version,
    input_tokens = p_input_tokens, output_tokens = p_output_tokens, summarized_at = now(),
    claim_token = null, processing_started_at = null, next_attempt_at = null,
    last_error = null, updated_at = now()
  where id = p_id and claim_token = p_token and status = 'processing';
  return to_jsonb(found);
end;
$$;

-- 10 minutes after the first failure, 40 after the second, then `failed`.
create or replace function public.fail_news_article(
  p_id uuid, p_token uuid, p_error text, p_max_attempts integer
)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.news_articles set
    status = case when attempts >= p_max_attempts then 'failed' else 'pending' end,
    next_attempt_at = case when attempts >= p_max_attempts then null
      else now() + make_interval(mins => 10 * (4 ^ (attempts - 1))::integer) end,
    claim_token = null, processing_started_at = null,
    last_error = left(p_error, 300), updated_at = now()
  where id = p_id and claim_token = p_token and status = 'processing';
  return to_jsonb(found);
end;
$$;

-- Claimed but never sent to the model (the run ran out of time): give back the
-- attempt and the allowance.
create or replace function public.release_news_article(p_id uuid, p_token uuid)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.news_articles set
    status = 'pending', attempts = greatest(0, attempts - 1), next_attempt_at = null,
    claim_token = null, processing_started_at = null, updated_at = now()
  where id = p_id and claim_token = p_token and status = 'processing';
  if not found then return to_jsonb(false); end if;
  update public.news_quota_usage set used = greatest(0, used - 1)
    where bucket = 'gemini' and day = (now() at time zone 'utc')::date;
  return to_jsonb(true);
end;
$$;

-- ---------------------------------------------------------------------------
-- What to fetch
-- ---------------------------------------------------------------------------
-- Tickers only, distinct, with no user attached. Definer because it reads
-- across every account; only the server role may run it.
create or replace function public.list_news_followed_symbols()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(symbol order by symbol), '[]'::jsonb) from (
    select w.symbol from public.watchlist_items w
    union
    select coalesce(t.underlying_symbol, t.symbol)
    from public.portfolio_transactions t
    join public.portfolios p on p.id = t.portfolio_id
    where p.deleted_at is null and p.archived_at is null
      and coalesce(t.underlying_symbol, t.symbol) is not null
  ) followed;
$$;

create or replace function public.get_news_ingest_state(p_provider text)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(scope, last_success_at), '{}'::jsonb)
  from public.news_ingest_state where provider = p_provider;
$$;

create or replace function public.set_news_ingest_state(p_provider text, p_scopes text[], p_at timestamptz)
returns jsonb language plpgsql set search_path = '' as $$
begin
  insert into public.news_ingest_state (provider, scope, last_success_at)
    select p_provider, s, p_at from (select distinct unnest(p_scopes) as s) scopes
    order by s
    on conflict (provider, scope) do update set
      last_success_at = greatest(public.news_ingest_state.last_success_at, excluded.last_success_at),
      updated_at = now();
  return to_jsonb(true);
end;
$$;

-- ---------------------------------------------------------------------------
-- What a page may read
-- ---------------------------------------------------------------------------
create or replace function public.news_article_view(a public.news_articles)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'title', a.original_title, 'source', a.source, 'url', a.url,
    'image_url', a.image_url, 'published_at', a.published_at, 'status', a.status,
    'is_market', a.is_market, 'summary', a.summary, 'summarized_at', a.summarized_at,
    'symbols', (select coalesce(jsonb_agg(s.symbol order by s.symbol), '[]'::jsonb)
      from public.news_article_symbols s where s.article_id = a.id)
  );
$$;

-- p_symbols null: the market list, without stories of low market relevance.
-- Otherwise: every story carrying one of the tickers, whatever its relevance.
create or replace function public.list_news_articles(p_symbols text[], p_limit integer)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.news_article_view(a) order by a.published_at desc, a.id), '[]'::jsonb)
  from public.news_articles a
  where a.id in (
    select n.id from public.news_articles n
    where case when p_symbols is null
      then n.is_market and coalesce(n.summary->>'us_market_relevance', '') <> 'low'
      else n.id in (select s.article_id from public.news_article_symbols s where s.symbol = any(p_symbols))
      end
    order by n.published_at desc, n.id
    limit least(greatest(p_limit, 0), 200)
  );
$$;

create or replace function public.get_news_article(p_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select public.news_article_view(a) from public.news_articles a where a.id = p_id;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'reserve_news_quota(text, integer, integer)',
    'upsert_news_articles(jsonb)',
    'claim_news_articles(integer, integer, integer, integer, integer)',
    'complete_news_article(uuid, uuid, jsonb, text, text, integer, integer)',
    'fail_news_article(uuid, uuid, text, integer)',
    'release_news_article(uuid, uuid)',
    'list_news_followed_symbols()',
    'get_news_ingest_state(text)',
    'set_news_ingest_state(text, text[], timestamptz)',
    'news_article_view(public.news_articles)',
    'list_news_articles(text[], integer)',
    'get_news_article(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;

commit;
