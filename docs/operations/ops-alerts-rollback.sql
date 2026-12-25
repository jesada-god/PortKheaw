-- Undoes supabase/migrations/202612250004_ops_alerts.sql and keeps every event.
-- The app keeps working: alerts stop and the week says there is no data yet.
begin;

drop function if exists public.admin_record_email_reveal(text);
drop function if exists public.admin_ops_history();
drop function if exists public.ops_mark_alerted(bigint, boolean);
drop function if exists public.ops_due_alerts();

-- The earlier definition, from 202612250003.
create or replace function public.ops_sync_incidents(p_open jsonb, p_measured text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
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

alter table public.ops_incidents drop column if exists alerted_at, drop column if exists recovery_alerted_at;

commit;
