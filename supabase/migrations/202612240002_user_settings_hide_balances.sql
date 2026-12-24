-- ===========================================================================
-- "ซ่อนยอดเงิน" follows the account, not just the browser
-- ===========================================================================
--
-- The eye button has been remembered per browser (local storage). Hiding the
-- balances on a phone therefore did nothing for the laptop, which is the wrong
-- way round for a privacy setting: the reader means "hide my money", not "hide
-- it on this one screen".
--
-- Null means the owner has never pressed it while signed in, and the browser's
-- own value keeps deciding — so every existing account behaves exactly as it
-- did until its first press after this ships.
--
-- Covered by the existing row-level policies on `user_settings` (own row only);
-- no new grant is needed. Additive and re-runnable.
alter table public.user_settings
  add column if not exists hide_balances boolean,
  add column if not exists hide_balances_updated_at timestamptz;

comment on column public.user_settings.hide_balances is
  'Eye button on balances. Null: never chosen while signed in; the browser value applies.';
