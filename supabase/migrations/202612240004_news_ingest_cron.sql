-- ============================================================================
-- THE SCHEDULE FOR /api/cron/news, AS A SWITCH.
-- ============================================================================
--
-- STATUS: NOT YET APPLIED
-- VERIFIED: 2026-12-23, by reading its text only: pg_cron, pg_net and Vault are not available locally.
--
-- Applying this file schedules NOTHING. It adds two functions; the job starts
-- when somebody runs the first one:
--
--   select public.start_news_ingest_cron();
--   select public.stop_news_ingest_cron();
--
-- The bearer secret is the one the alerts job already keeps in Vault, which is
-- the deployment's CRON_SECRET. It is read when the job runs and never copied.
--
-- Minutes 5, 20, 35 and 50: every 15 minutes, off the alerts job's own tick.
begin;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.stop_news_ingest_cron()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  existing bigint;
begin
  select jobid into existing from cron.job where jobname = 'portkheaw-news-ingest' limit 1;
  if existing is null then return false; end if;
  return cron.unschedule(existing);
end;
$$;

create or replace function public.start_news_ingest_cron()
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets where name = 'portkheaw_notification_cron_secret'
  ) then
    raise exception 'Cron secret is not configured' using errcode = 'P0002';
  end if;
  perform public.stop_news_ingest_cron();
  return cron.schedule(
    'portkheaw-news-ingest',
    '5,20,35,50 * * * *',
    $command$
      select net.http_get(
        url := 'https://portkheaw.vercel.app/api/cron/news',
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

revoke all on function public.start_news_ingest_cron() from public, anon, authenticated;
revoke all on function public.stop_news_ingest_cron() from public, anon, authenticated;
grant execute on function public.start_news_ingest_cron() to service_role;
grant execute on function public.stop_news_ingest_cron() to service_role;

commit;
