-- Ends the free launch period: access follows each account's plan again.
-- Set OPEN_ACCESS to false and deploy first, then run this.
-- Portfolios beyond the Basic limit are kept and become read-only.
begin;

create or replace function public.resolve_effective_access_tier(
  input_user_id uuid,
  input_as_of timestamptz
)
returns text
language sql
stable
security definer set search_path = ''
as $$
  select coalesce((
    select case
      when roles.role = 'admin'
        and preview.mode is not null
        and preview.expires_at > input_as_of
        then case preview.mode
          when 'basic' then 'basic'
          when 'pro' then 'pro'
          when 'elite' then 'elite'
          when 'elite_trial' then 'elite'
          when 'expired_trial' then 'basic'
          -- 'actual' is not a stored state; anything else is unrecognised. Both
          -- mean "no simulation is running", which for an administrator is Elite.
          else 'elite'
        end
      when roles.role = 'admin' then 'elite'
      else public.resolve_effective_subscription_tier(input_user_id, input_as_of)
    end
    from (select input_user_id as subject_id) as subject
    left join public.user_roles as roles on roles.user_id = subject.subject_id
    left join public.admin_access_previews as preview on preview.user_id = subject.subject_id
    where subject.subject_id is not null
  ), 'basic')
$$;

revoke all on function public.resolve_effective_access_tier(uuid,timestamptz)
  from public, anon, authenticated;

commit;
