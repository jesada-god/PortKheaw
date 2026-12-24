-- ============================================================================
-- THE SCHEDULE FOR /api/cron/valuation, AS A SWITCH.
-- ============================================================================
--
-- STATUS: NOT YET APPLIED
-- VERIFIED: 2026-12-24, by comparison with the news schedule already in production.
-- QUEUE: 202612250001, 202612250002
--
-- Applying this file schedules NOTHING. It adds two functions; the job starts
-- when somebody runs the first one:
--
--   select public.start_valuation_cron();
--   select public.stop_valuation_cron();
--
-- The bearer secret is the one the alerts job keeps in Vault. It is read when the
-- job runs and never copied. Minutes 8, 18 … 58, off the news and alerts ticks;
-- most ticks only ask the regulator whether a few companies have filed.
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.stop_valuation_cron()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  existing bigint;
begin
  select jobid into existing from cron.job where jobname = 'portkheaw-valuation' limit 1;
  if existing is null then return false; end if;
  return cron.unschedule(existing);
end;
$$;

create or replace function public.start_valuation_cron()
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets where name = 'portkheaw_notification_cron_secret'
  ) then
    raise exception 'Cron secret is not configured' using errcode = 'P0002';
  end if;
  perform public.stop_valuation_cron();
  return cron.schedule(
    'portkheaw-valuation',
    '8-58/10 * * * *',
    $command$
      select net.http_get(
        url := 'https://portkheaw.vercel.app/api/cron/valuation',
        headers := jsonb_build_object(
          'Authorization',
          'Bearer ' || (
            select decrypted_secret from vault.decrypted_secrets
            where name = 'portkheaw_notification_cron_secret' limit 1
          )
        ),
        timeout_milliseconds := 60000
      );
    $command$
  );
end;
$$;

revoke all on function public.start_valuation_cron() from public, anon, authenticated;
revoke all on function public.stop_valuation_cron() from public, anon, authenticated;
grant execute on function public.start_valuation_cron() to service_role;
grant execute on function public.stop_valuation_cron() to service_role;

commit;
