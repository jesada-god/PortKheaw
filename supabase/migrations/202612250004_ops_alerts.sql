-- ============================================================================
-- THE OPERATIONS CENTRE: WHEN IT BROKE, WHO WAS TOLD, AND THE LAST SEVEN DAYS.
-- ============================================================================
--
-- STATUS: APPLIED 2026-12-25 (run by the owner)
-- VERIFIED: 2026-12-25, by running it on a local Postgres in the test suite.
--
-- Needs 202612250003. The app works without this file: incidents then start at
-- the time of the check, nobody is alerted and the week is "no data yet".
--
-- To undo it: docs/operations/ops-alerts-rollback.sql.
begin;

-- When the operators were told that it broke, and that it recovered.
alter table public.ops_incidents
  add column if not exists alerted_at timestamptz,
  add column if not exists recovery_alerted_at timestamptz;

-- As before, and an item may now say when its trouble began. That time is kept
-- between the end of the service's previous incident and now.
create or replace function public.ops_sync_incidents(p_open jsonb, p_measured text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- A service nobody could measure is neither fixed nor broken, so it is left alone.
  update public.ops_incidents as known set closed_at = now()
    where known.closed_at is null and known.service = any(p_measured)
      and not exists (select 1 from jsonb_array_elements(p_open) as o where o->>'service' = known.service);
  insert into public.ops_incidents as known (service, code, level, headline, build, opened_at)
    select o->>'service', o->>'code', o->>'level', left(o->>'headline', 120), o->>'build',
      least(now(), greatest(
        coalesce((o->>'opened_at')::timestamptz, now()),
        now() - interval '7 days',
        (select max(before.closed_at) from public.ops_incidents as before where before.service = o->>'service')))
    from jsonb_array_elements(p_open) as o
    order by 1
  on conflict (service) where closed_at is null do update set
    code = excluded.code, level = excluded.level, headline = excluded.headline;
end;
$$;

-- What the operators have not been told yet. A service that keeps breaking and
-- recovering is announced at most once in 30 minutes; one that stays down is
-- announced when those are over. Only an announced failure has a recovery.
create or replace function public.ops_due_alerts()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'service', i.service, 'headline', i.headline, 'now', now(),
      'opened_at', i.opened_at, 'closed_at', i.closed_at) order by i.id), '[]'::jsonb)
  from public.ops_incidents as i
  where (i.closed_at is null and i.level = 'down' and i.alerted_at is null
      and not exists (select 1 from public.ops_incidents as other
        where other.service = i.service and other.alerted_at > now() - interval '30 minutes'))
    or (i.closed_at is not null and i.alerted_at is not null and i.recovery_alerted_at is null);
$$;

create or replace function public.ops_mark_alerted(p_id bigint, p_recovered boolean)
returns void language sql security definer set search_path = '' as $$
  update public.ops_incidents set
    alerted_at = case when p_recovered then alerted_at else coalesce(alerted_at, now()) end,
    recovery_alerted_at = case when p_recovered then coalesce(recovery_alerted_at, now()) else recovery_alerted_at end
  where id = p_id;
$$;

-- Seven days in 28 quarters of a day, by the clock in Bangkok (UTC+7, no summer
-- time). A slot is the number of quarters since 1970 on that clock. What browsers
-- report is left out, as it is when the web's colour is decided.
create or replace function public.admin_ops_history()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  this_slot bigint := floor((extract(epoch from now()) + 25200) / 21600);
begin
  if not public.is_platform_admin((select auth.uid())) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return jsonb_build_object('slot', this_slot, 'rows', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'slot', q.slot, 'service', q.service, 'passed', q.passed, 'failed', q.failed, 'empty', q.empty,
      'ms_total', q.ms_total, 'ms_count', q.ms_count) order by q.slot, q.service), '[]'::jsonb)
    from (
      select floor((extract(epoch from m.minute) + 25200) / 21600)::bigint as slot, m.service,
        sum(m.ok + m.slow) as passed, sum(m.failed) as failed, sum(m.empty) as empty,
        sum(m.ms_total) as ms_total, sum(m.ms_count) as ms_count
      from public.ops_minute as m
      where m.minute >= to_timestamp((this_slot - 27) * 21600 - 25200) and m.stage not in ('browser', 'page-load')
      group by 1, 2
      having sum(m.ok + m.slow + m.failed + m.empty) > 0
    ) as q));
end;
$$;

-- An operator looked at whole addresses in the account list. Which page of the
-- list, or whose address, is not kept.
create or replace function public.admin_record_email_reveal(p_request_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin((select auth.uid())) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  perform public.record_admin_audit_event(
    (select auth.uid()), 'accounts.email.revealed', 'accounts', 'activity_list', '{}'::jsonb, '{}'::jsonb, p_request_id);
end;
$$;

revoke all on function public.ops_sync_incidents(jsonb, text[]) from public, anon, authenticated;
revoke all on function public.ops_due_alerts() from public, anon, authenticated;
revoke all on function public.ops_mark_alerted(bigint, boolean) from public, anon, authenticated;
grant execute on function public.ops_sync_incidents(jsonb, text[]) to service_role;
grant execute on function public.ops_due_alerts() to service_role;
grant execute on function public.ops_mark_alerted(bigint, boolean) to service_role;
revoke all on function public.admin_ops_history() from public, anon;
grant execute on function public.admin_ops_history() to authenticated;

revoke all on function public.admin_record_email_reveal(text) from public, anon;
grant execute on function public.admin_record_email_reveal(text) to authenticated;

commit;
