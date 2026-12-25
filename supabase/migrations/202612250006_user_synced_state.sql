begin;

-- ===========================================================================
-- What the reader set or left open on one device, on every device they use
-- ===========================================================================
--
-- Theme, chart settings, option lines, the default option fee, recently viewed
-- stocks, the unsaved simulator draft and reduced motion were all remembered per
-- browser, so one account behaved differently on each device.
--
-- One row per thing, not columns on `user_settings`: that row is read whole by
-- the alert sweep for every account, and two devices changing two things at once
-- must not overwrite each other.
--
-- No row means never set while signed in, and the browser's own value applies. A
-- null value means it was cleared on purpose, so other devices clear theirs.
-- Nothing here grants anything: a paid theme is checked against the plan on use.
--
-- Additive and re-runnable.

create table if not exists public.user_synced_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null check (key ~ '^[a-z-]{1,32}(:[A-Z0-9][A-Z0-9.-]{0,19})?$'),
  value jsonb check (octet_length(value::text) <= 60000),
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.user_synced_state enable row level security;
revoke all on table public.user_synced_state from public, anon, authenticated;
grant select, insert, update on table public.user_synced_state to authenticated;
grant all on table public.user_synced_state to service_role;

drop policy if exists "Users can read own synced state" on public.user_synced_state;
create policy "Users can read own synced state" on public.user_synced_state for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users can create own synced state" on public.user_synced_state;
create policy "Users can create own synced state" on public.user_synced_state for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Users can update own synced state" on public.user_synced_state;
create policy "Users can update own synced state" on public.user_synced_state for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop trigger if exists reject_write_from_deleting_account on public.user_synced_state;
create trigger reject_write_from_deleting_account
  before insert or update or delete on public.user_synced_state
  for each row execute function public.reject_write_from_deleting_account();

-- ---------------------------------------------------------------------------
-- Account deletion: both lists from `202608310004`, with this table added.
-- ---------------------------------------------------------------------------

create or replace function public.purge_account_data(input_user_id uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  /*
   * Rows owned through a PARENT rather than through a user column, deleted
   * before the parent is. Each entry is (table, foreign key, parent table,
   * parent's user column), and the order within this list matters as much as
   * the list itself — a grandchild has to precede its child.
   *
   * Unchanged by this migration.
   */
  child constant text[][] := array[
    ['portfolio_transactions', 'portfolio_id', 'portfolios', 'user_id'],
    ['portfolio_option_positions', 'portfolio_id', 'portfolios', 'user_id'],
    ['portfolio_option_targets', 'portfolio_id', 'portfolios', 'user_id'],
    ['watchlist_items', 'watchlist_id', 'watchlists', 'user_id']
  ];
  owned constant text[][] := array[
    ['support_tickets', 'user_id'],
    ['refund_requests', 'user_id'],
    ['purchase_consents', 'user_id'],
    ['option_simulations', 'user_id'],
    ['stock_plans', 'user_id'],
    ['price_alerts', 'user_id'],
    ['notifications', 'user_id'],
    ['queued_notifications', 'user_id'],
    ['push_deliveries', 'user_id'],
    ['push_subscriptions', 'user_id'],
    /*
      Which release notes this reader has seen. Added here; it took the slot
      `notification_preferences` occupied, which is a table that does not exist.
    */
    ['user_release_note_state', 'user_id'],
    ['portfolios', 'user_id'],
    ['watchlists', 'user_id'],
    ['user_synced_state', 'user_id'],
    ['user_settings', 'user_id'],
    ['billing_pending_payments', 'user_id'],
    ['admin_access_previews', 'user_id'],
    ['user_subscriptions', 'user_id'],
    ['user_roles', 'user_id'],
    ['profiles', 'id']
  ];
  anonymized constant text[][] := array[
    ['support_thread_messages', 'author_user_id'],
    ['support_attachments', 'uploaded_by'],
    ['beta_funnel_events', 'user_id']
  ];
  entry text[];
begin
  if input_user_id is null then
    raise exception 'ACCOUNT_DELETION_USER_REQUIRED' using errcode = '22023';
  end if;

  -- Severed first: these rows survive the person, so the link to them must be
  -- cut before the rows they hang off are removed.
  --
  -- Each step is guarded on the *column* rather than the table, so a deployment
  -- whose schema predates one of these tables — `stock_plans` included, on an
  -- environment that has not yet applied `202608150001` — skips that step
  -- instead of aborting the purge halfway.
  foreach entry slice 1 in array anonymized loop
    if exists (
      select 1 from information_schema.columns as candidate
      where candidate.table_schema = 'public'
        and candidate.table_name = entry[1]
        and candidate.column_name = entry[2]
    ) then
      execute format('update public.%I set %I = null where %I = $1', entry[1], entry[2], entry[2])
        using input_user_id;
    end if;
  end loop;

  -- Then the children, each through the parents this account owns. Guarded on
  -- BOTH columns for the same reason the other loops are guarded on one: an
  -- environment missing either table skips the step rather than failing.
  foreach entry slice 1 in array child loop
    if exists (
      select 1 from information_schema.columns as candidate
      where candidate.table_schema = 'public'
        and candidate.table_name = entry[1]
        and candidate.column_name = entry[2]
    ) and exists (
      select 1 from information_schema.columns as candidate
      where candidate.table_schema = 'public'
        and candidate.table_name = entry[3]
        and candidate.column_name = entry[4]
    ) then
      execute format(
        'delete from public.%I where %I in (select id from public.%I where %I = $1)',
        entry[1], entry[2], entry[3], entry[4]
      ) using input_user_id;
    end if;
  end loop;

  foreach entry slice 1 in array owned loop
    if exists (
      select 1 from information_schema.columns as candidate
      where candidate.table_schema = 'public'
        and candidate.table_name = entry[1]
        and candidate.column_name = entry[2]
    ) then
      execute format('delete from public.%I where %I = $1', entry[1], entry[2])
        using input_user_id;
    end if;
  end loop;

  /*
   * Deliberately kept: `billing_invoices`, `billing_webhook_events`,
   * `billing_refund_events`, `admin_audit_events` and `support_audit_events`.
   * They are the accounting and audit record, they carry no name, mailbox,
   * address or card, and their `user_id` columns have no foreign key — so once
   * the auth user is gone the value is an identifier that resolves to nobody.
   *
   * Deliberately kept for a different reason: `account_lifecycle`. It is the
   * state machine driving the deletion that is running right now — see the
   * header. It goes with the auth user, by cascade.
   */
end;
$$;

revoke all on function public.purge_account_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_account_data(uuid) to service_role;

-- The completeness proof has to look for the same rows the purge removes, or
-- the reconciler would read zero over tables the purge never touched and delete
-- an auth user whose rows are still in them. The two lists below are the two
-- above, minus the `anonymized` group — a severed row is not residual data.
create or replace function public.account_residual_data_count(input_user_id uuid)
returns integer
language plpgsql
stable
security definer set search_path = ''
as $$
declare
  child constant text[][] := array[
    ['portfolio_transactions', 'portfolio_id', 'portfolios', 'user_id'],
    ['portfolio_option_positions', 'portfolio_id', 'portfolios', 'user_id'],
    ['portfolio_option_targets', 'portfolio_id', 'portfolios', 'user_id'],
    ['watchlist_items', 'watchlist_id', 'watchlists', 'user_id']
  ];
  owned constant text[][] := array[
    ['support_tickets', 'user_id'],
    ['refund_requests', 'user_id'],
    ['purchase_consents', 'user_id'],
    ['option_simulations', 'user_id'],
    ['stock_plans', 'user_id'],
    ['price_alerts', 'user_id'],
    ['notifications', 'user_id'],
    ['queued_notifications', 'user_id'],
    ['push_deliveries', 'user_id'],
    ['push_subscriptions', 'user_id'],
    ['user_release_note_state', 'user_id'],
    ['portfolios', 'user_id'],
    ['watchlists', 'user_id'],
    ['user_synced_state', 'user_id'],
    ['user_settings', 'user_id'],
    ['billing_pending_payments', 'user_id'],
    ['admin_access_previews', 'user_id'],
    ['user_subscriptions', 'user_id'],
    ['user_roles', 'user_id'],
    ['profiles', 'id']
  ];
  entry text[];
  total integer := 0;
  found_rows integer;
begin
  if input_user_id is null then
    raise exception 'ACCOUNT_DELETION_USER_REQUIRED' using errcode = '22023';
  end if;

  foreach entry slice 1 in array child loop
    if exists (
      select 1 from information_schema.columns as candidate
      where candidate.table_schema = 'public'
        and candidate.table_name = entry[1]
        and candidate.column_name = entry[2]
    ) and exists (
      select 1 from information_schema.columns as candidate
      where candidate.table_schema = 'public'
        and candidate.table_name = entry[3]
        and candidate.column_name = entry[4]
    ) then
      execute format(
        'select count(*)::integer from public.%I where %I in (select id from public.%I where %I = $1)',
        entry[1], entry[2], entry[3], entry[4]
      ) into found_rows using input_user_id;
      total := total + coalesce(found_rows, 0);
    end if;
  end loop;

  foreach entry slice 1 in array owned loop
    if exists (
      select 1 from information_schema.columns as candidate
      where candidate.table_schema = 'public'
        and candidate.table_name = entry[1]
        and candidate.column_name = entry[2]
    ) then
      execute format('select count(*)::integer from public.%I where %I = $1', entry[1], entry[2])
        into found_rows using input_user_id;
      total := total + coalesce(found_rows, 0);
    end if;
  end loop;

  return total;
end;
$$;

revoke all on function public.account_residual_data_count(uuid) from public, anon, authenticated;
grant execute on function public.account_residual_data_count(uuid) to service_role;

commit;
