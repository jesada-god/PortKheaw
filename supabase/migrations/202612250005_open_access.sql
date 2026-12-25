begin;

-- Launch period: every member uses the whole product for free.
--
-- The database half of OPEN_ACCESS (src/lib/subscription/open-access.ts). Apply
-- it before deploying the application. Only the tier that opens features moves;
-- plans, trials, billing and the 10-portfolio limits are untouched, and an
-- administrator's preview still behaves as the plan being previewed.
-- Undo with docs/operations/open-access-rollback.sql.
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
      -- Open access: any real account opens everything. No stored plan is changed.
      when exists (
        select 1 from public.user_subscriptions as subscription
        where subscription.user_id = input_user_id
      ) then 'elite'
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
