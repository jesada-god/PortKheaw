-- Undoes supabase/migrations/202612250003_ops_center.sql, and 202612250004 with it.
--
-- Set OPS_EVENTS_ENABLED=false in Vercel and redeploy first. That alone stops
-- every write, and is enough in most cases; the tables do no harm if left.
-- Running this deletes the collected events. Nothing else reads them.
begin;

drop function if exists public.admin_record_email_reveal(text);
drop function if exists public.admin_ops_history();
drop function if exists public.ops_mark_alerted(bigint, boolean);
drop function if exists public.ops_due_alerts();
drop function if exists public.admin_ops_pause_ai(uuid, integer, text);
drop function if exists public.admin_ops_retry_news(uuid, text);
drop function if exists public.admin_ops_snapshot(bigint);
drop function if exists public.ops_snapshot(bigint);
drop function if exists public.ops_event_view(public.ops_events);
drop function if exists public.ops_ai_paused_until();
drop function if exists public.ops_sync_incidents(jsonb, text[]);
drop function if exists public.ops_record(jsonb, jsonb, jsonb);
drop function if exists public.ops_cleanup();
drop table if exists public.ops_actions, public.ops_controls, public.ops_incidents,
  public.ops_job_runs, public.ops_minute, public.ops_events;

-- The earlier definition, from 202608050007.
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
      where run.completed_at is not null
      order by run.completed_at desc
      limit 1
    ), 'unknown')
$$;
revoke all on function public.platform_readiness() from public;
grant execute on function public.platform_readiness() to anon, authenticated;

commit;
