begin;

-- Backend security hardening — findings of the 2026-11-17 / 2026-11-26 audits.
--
-- STATUS: NOT YET APPLIED
-- VERIFIED: 2026-12-22, by reading this repository only; no hosted project was probed.
-- QUEUE: 202608310004, 202609200001, 202609200002, 202609200003, 202609200004, 202611260001, 202611270001
--
-- Forward-only. No earlier migration is edited. Covers:
--
--   A01  operator routines and operator RLS reads demand a second factor (aal2)
--        when reached with a user JWT, not only in the application.
--   N4   `is_platform_admin(uuid)` no longer answers for somebody else's id, so it
--        stops being an "is this uuid an operator?" oracle.
--   A02  the security lockdown is enforced in the database for release notes,
--        rollout changes and operator support/refund actions.
--   A03  push endpoints must belong to a real browser push service.
--   N1   the shared rate limiter is service-role only.
--   N2   the security-event writer refuses operator-only events from
--        non-operators and is throttled per account inside the database.
--   N3   the funnel writer refuses money/identity facts from anonymous callers
--        and is throttled per caller.
--   N5   every change to `user_roles` writes an audit row.

-- ---------------------------------------------------------------------------
-- A01 + N4. The operator predicate
-- ---------------------------------------------------------------------------
--
-- Three callers, three answers:
--
--   * a user JWT (`authenticated` / `anon`): true only for the caller's own id,
--     only when the token is `aal2`, and only for a stored `admin` role;
--   * `service_role` and direct database sessions (no JWT): the stored role, as
--     before — trusted server code and the SQL editor are not second-factor
--     sessions and are already privileged.
--
-- MFA enrollment does not depend on this function (it uses Supabase Auth and
-- `get_my_account_access`, which still reports the stored role), so an operator
-- at aal1 can still reach `/admin/security` and present the factor.
create or replace function public.is_platform_admin(input_user_id uuid)
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select case
    when coalesce((nullif(coalesce(current_setting('request.jwt.claim', true), current_setting('request.jwt.claims', true)), '')::jsonb) ->> 'role', '') in ('authenticated', 'anon') then
      input_user_id is not null
      and input_user_id = auth.uid()
      and coalesce((nullif(coalesce(current_setting('request.jwt.claim', true), current_setting('request.jwt.claims', true)), '')::jsonb) ->> 'aal', 'aal1') = 'aal2'
      and exists (
        select 1 from public.user_roles as viewer
        where viewer.user_id = input_user_id and viewer.role = 'admin'
      )
    else exists (
      select 1 from public.user_roles as viewer
      where viewer.user_id = input_user_id and viewer.role = 'admin'
    )
  end
$$;

revoke all on function public.is_platform_admin(uuid) from public, anon;
grant execute on function public.is_platform_admin(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- A02. Lockdown, in the database, for the remaining operator mutation classes
-- ---------------------------------------------------------------------------
--
-- Same shape as `enforce_security_lockdown_on_previews`: a trigger on the tables
-- operator routines write, so every path is covered — including routines added
-- later. The security and maintenance toggles write `app_runtime_settings` and
-- `admin_audit_events`, neither of which is guarded here, so the switch can
-- always be released.
create or replace function public.enforce_security_lockdown_on_operator_writes()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if public.is_security_locked_down() then
    raise exception 'SECURITY_LOCKDOWN' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function public.enforce_security_lockdown_on_operator_writes() from public, anon, authenticated;

drop trigger if exists app_release_notes_security_lockdown on public.app_release_notes;
create trigger app_release_notes_security_lockdown
  before insert or update or delete on public.app_release_notes
  for each row execute function public.enforce_security_lockdown_on_operator_writes();

drop trigger if exists beta_program_state_security_lockdown on public.beta_program_state;
create trigger beta_program_state_security_lockdown
  before insert or update or delete on public.beta_program_state
  for each row execute function public.enforce_security_lockdown_on_operator_writes();

drop trigger if exists beta_invites_security_lockdown on public.beta_invites;
create trigger beta_invites_security_lockdown
  before insert or update or delete on public.beta_invites
  for each row execute function public.enforce_security_lockdown_on_operator_writes();

-- Operator support/refund routines all write an `admin` row to
-- `support_audit_events` in the same transaction as the change, so refusing
-- that row rolls the whole operator action back. Reader actions write `user`
-- rows and are untouched.
create or replace function public.enforce_security_lockdown_on_operator_support()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if new.actor_role = 'admin' and public.is_security_locked_down() then
    raise exception 'SECURITY_LOCKDOWN' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_security_lockdown_on_operator_support() from public, anon, authenticated;

drop trigger if exists support_audit_events_security_lockdown on public.support_audit_events;
create trigger support_audit_events_security_lockdown
  before insert on public.support_audit_events
  for each row execute function public.enforce_security_lockdown_on_operator_support();

-- ---------------------------------------------------------------------------
-- A03. Push endpoints
-- ---------------------------------------------------------------------------
--
-- Mirrors `src/lib/push/endpoint-policy.ts`. A trigger rather than a CHECK so
-- that rows written before this rule exist are not rejected by the migration;
-- the application re-checks every endpoint before it sends.
create or replace function public.is_allowed_push_endpoint(input_endpoint text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select input_endpoint is not null
    and char_length(input_endpoint) <= 2048
    and input_endpoint ~* '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com|[a-z0-9.-]+\.push\.apple\.com)(:443)?/'
$$;

create or replace function public.enforce_push_endpoint_policy()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if not public.is_allowed_push_endpoint(new.endpoint) then
    raise exception 'Invalid push subscription' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_push_endpoint_policy() from public, anon, authenticated;

drop trigger if exists push_subscriptions_endpoint_policy on public.push_subscriptions;
create trigger push_subscriptions_endpoint_policy
  before insert or update of endpoint on public.push_subscriptions
  for each row execute function public.enforce_push_endpoint_policy();

-- ---------------------------------------------------------------------------
-- N1. The rate limiter is server-only
-- ---------------------------------------------------------------------------
--
-- Bucket keys are a hash of a scope and an email/account id, which anybody can
-- compute. With the public key, a stranger could exhaust any account's sign-in
-- and password-reset budget, or fill the table with junk keys. The application
-- now consults the limiter with the service role.
revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- N2. The security-event writer
-- ---------------------------------------------------------------------------
create index if not exists admin_audit_events_security_actor_idx
  on public.admin_audit_events (actor_user_id, created_at desc)
  where target_type = 'security';

create or replace function public.record_security_event(
  input_event_key text,
  input_target_ref text,
  input_observed_count integer,
  input_outcome text,
  input_request_id text
)
returns text
language plpgsql
volatile
security definer set search_path = ''
as $$
declare
  requesting_user uuid := (select auth.uid());
  clean_outcome text;
  recent integer;
begin
  if requesting_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if input_event_key is null or not (input_event_key = any(public.security_event_keys())) then
    return 'invalid_event';
  end if;

  -- Events that assert an operator did something may only come from an
  -- operator. Anybody may still record a refusal or a spike about themselves.
  if input_event_key in ('admin.access.granted', 'admin.destructive.performed', 'security.subscription.override')
     and not public.is_platform_admin(requesting_user) then
    return 'refused';
  end if;

  -- A per-account ceiling the caller cannot step around by skipping the
  -- application's own in-memory throttle.
  select count(*) into recent
  from public.admin_audit_events as events
  where events.target_type = 'security'
    and events.actor_user_id = requesting_user
    and events.created_at > statement_timestamp() - interval '1 hour';
  if recent >= 60 then
    return 'throttled';
  end if;

  clean_outcome := case
    when input_outcome in ('allowed', 'denied', 'throttled', 'observed') then input_outcome
    else 'unknown'
  end;

  insert into public.admin_audit_events (
    actor_user_id, actor_role, action, target_type, target_ref,
    before_summary, after_summary, request_id
  ) values (
    requesting_user,
    'system',
    left(input_event_key, 80),
    'security',
    left(nullif(btrim(coalesce(input_target_ref, '')), ''), 160),
    '{}'::jsonb,
    jsonb_build_object(
      'outcome', clean_outcome,
      'observedCount', greatest(0, least(coalesce(input_observed_count, 0), 1000000))
    ),
    left(nullif(btrim(coalesce(input_request_id, '')), ''), 64)
  );

  return 'recorded';
end;
$$;

revoke all on function public.record_security_event(text, text, integer, text, text) from public, anon;
grant execute on function public.record_security_event(text, text, integer, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- N3. The funnel writer
-- ---------------------------------------------------------------------------
create index if not exists beta_funnel_events_actor_recent_idx
  on public.beta_funnel_events (user_id, occurred_at desc);

create or replace function public.record_beta_funnel_event(
  input_event_key text,
  input_plan_key text,
  input_payment_rail text,
  input_feature_key text,
  input_dedupe_scope text
)
returns text
language plpgsql
security definer set search_path = ''
as $$
declare
  requesting_user uuid := (select auth.uid());
  observed timestamptz := statement_timestamp();
  bangkok_date date := (observed at time zone 'Asia/Bangkok')::date;
  current_stage text;
  plan text := nullif(btrim(coalesce(input_plan_key, '')), '');
  rail text := nullif(btrim(coalesce(input_payment_rail, '')), '');
  feature text := nullif(btrim(coalesce(input_feature_key, '')), '');
  scope text := nullif(btrim(coalesce(input_dedupe_scope, '')), '');
  composed_key text;
  recent integer;
begin
  if input_event_key not in (
    'signup_completed', 'subscription_viewed', 'checkout_started', 'checkout_returned',
    'checkout_canceled', 'payment_succeeded', 'paywall_blocked',
    'promptpay_renewal_help_viewed', 'promptpay_renewal_paid', 'feature_used_before_purchase',
    'landing_viewed', 'trial_started', 'portfolio_created', 'stock_detail_viewed',
    'tool_opened', 'feature_used', 'onboarding_path_chosen'
  ) then
    return 'invalid_event';
  end if;

  -- Facts about an account (it signed up, paid, started a trial, checked out)
  -- cannot be asserted by a caller who is not signed in.
  if requesting_user is null and input_event_key in (
    'signup_completed', 'checkout_started', 'checkout_returned', 'checkout_canceled',
    'payment_succeeded', 'promptpay_renewal_paid', 'trial_started', 'portfolio_created',
    'feature_used_before_purchase', 'onboarding_path_chosen'
  ) then
    return 'refused';
  end if;

  if rail is not null and rail not in ('card', 'promptpay') then return 'invalid_rail'; end if;
  if plan is not null and char_length(plan) > 40 then return 'invalid_plan'; end if;
  if feature is not null and char_length(feature) > 60 then return 'invalid_feature'; end if;
  if scope is null or char_length(scope) > 120 then return 'invalid_scope'; end if;

  -- A ceiling per account, and one shared ceiling for signed-out traffic, so a
  -- script cannot inflate the rollout report with fresh dedupe scopes.
  if requesting_user is not null then
    select count(*) into recent from public.beta_funnel_events as event
    where event.user_id = requesting_user and event.occurred_at > observed - interval '1 hour';
    if recent >= 120 then return 'throttled'; end if;
  else
    select count(*) into recent from public.beta_funnel_events as event
    where event.user_id is null and event.occurred_at > observed - interval '1 minute';
    if recent >= 300 then return 'throttled'; end if;
  end if;

  select state.stage into current_stage from public.beta_program_state as state where state.singleton;
  current_stage := coalesce(current_stage, 'unknown');

  composed_key := coalesce(requesting_user::text, 'anon') || ':' || input_event_key || ':' || scope;
  if char_length(composed_key) > 200 then return 'invalid_scope'; end if;

  insert into public.beta_funnel_events (
    user_id, event_key, plan_key, payment_rail, feature_key,
    beta_stage, local_date, occurred_at, dedupe_key
  ) values (
    requesting_user, input_event_key, plan, rail, feature,
    current_stage, bangkok_date, observed, composed_key
  )
  on conflict (dedupe_key) do nothing;

  if not found then return 'duplicate'; end if;
  return 'recorded';
end;
$$;

revoke all on function public.record_beta_funnel_event(text, text, text, text, text) from public;
grant execute on function public.record_beta_funnel_event(text, text, text, text, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- N5. Every change to who is an operator is recorded
-- ---------------------------------------------------------------------------
--
-- Roles are granted outside the application (SQL editor, service role), which
-- until now left no trace in the console. `actor_role = 'system'` because the
-- writer is often not an operator session at all; `actor_user_id` is the JWT
-- subject when there is one and null otherwise.
create or replace function public.audit_user_role_change()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  before_role text := case when tg_op in ('UPDATE', 'DELETE') then old.role else null end;
  after_role text := case when tg_op in ('INSERT', 'UPDATE') then new.role else null end;
  subject uuid := coalesce(new.user_id, old.user_id);
begin
  -- A fresh signup inserting the default role is not a privilege change.
  if tg_op = 'INSERT' and after_role is distinct from 'admin' then
    return new;
  end if;
  -- An ordinary account being deleted cascades its `user` row; not a privilege change.
  if tg_op = 'DELETE' and before_role is distinct from 'admin' then
    return old;
  end if;
  if tg_op = 'UPDATE' and before_role is not distinct from after_role then
    return new;
  end if;

  insert into public.admin_audit_events (
    actor_user_id, actor_role, action, target_type, target_ref,
    before_summary, after_summary, request_id
  ) values (
    (select auth.uid()),
    'system',
    'security.role.changed',
    'security',
    left('user_role:' || subject::text, 160),
    jsonb_build_object('role', before_role),
    jsonb_build_object('role', after_role, 'via', coalesce((nullif(coalesce(current_setting('request.jwt.claim', true), current_setting('request.jwt.claims', true)), '')::jsonb) ->> 'role', current_user)),
    null
  );
  return coalesce(new, old);
end;
$$;

revoke all on function public.audit_user_role_change() from public, anon, authenticated;

drop trigger if exists user_roles_audit on public.user_roles;
create trigger user_roles_audit
  after insert or update or delete on public.user_roles
  for each row execute function public.audit_user_role_change();

commit;
