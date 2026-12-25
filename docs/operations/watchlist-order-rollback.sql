-- Undoes 202612260001_watchlist_order.sql. Readers lose the order they arranged;
-- no stock leaves any list. The application falls back by itself.
begin;
drop function if exists public.set_watchlist_order(uuid, text[]);
alter table public.watchlists drop column if exists symbol_order;
commit;
