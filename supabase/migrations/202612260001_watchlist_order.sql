begin;

/*
  The reader's own order for one list, kept on the list itself.

  One array and not a position per item: dragging one stock then writes one row,
  two devices cannot leave half of each other's numbering, and a stock taken out
  and put back with "undo" returns to its place. A symbol the list no longer
  holds is ignored when it is read, and one the order has never heard of (just
  added) is shown first. Null means never arranged: the page keeps its old order.

  Apply before deploying the application. Undo with
  docs/operations/watchlist-order-rollback.sql.
*/
alter table public.watchlists
  add column if not exists symbol_order text[];

comment on column public.watchlists.symbol_order is
  'Symbols in the order the reader dragged them into; null when never arranged. Set only through public.set_watchlist_order, which checks ownership.';

create or replace function public.set_watchlist_order(target_watchlist_id uuid, input_symbols text[])
returns void
language plpgsql
security definer set search_path = ''
as $$
declare requesting_user uuid := (select auth.uid());
begin
  if requesting_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if coalesce(cardinality(input_symbols), 0) not between 1 and 2000 then
    raise exception 'Between 1 and 2000 symbols expected' using errcode = '22023';
  end if;

  -- Only what the list really holds is stored, each symbol once, first place wins.
  update public.watchlists as list
  set symbol_order = (
    select coalesce(array_agg(wanted.symbol order by wanted.place), '{}')
    from (
      select upper(btrim(given.symbol)) as symbol, min(given.place) as place
      from unnest(input_symbols) with ordinality as given(symbol, place)
      group by 1
    ) as wanted
    join public.watchlist_items as item
      on item.watchlist_id = list.id and item.symbol = wanted.symbol
  )
  where list.id = target_watchlist_id and list.user_id = requesting_user;

  if not found then
    raise exception 'Watchlist not found' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.set_watchlist_order(uuid, text[]) from public, anon;
grant execute on function public.set_watchlist_order(uuid, text[]) to authenticated;

commit;
