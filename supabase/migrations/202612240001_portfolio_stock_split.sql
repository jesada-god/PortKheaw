-- ===========================================================================
-- แตกหุ้น / รวมหุ้น — stock splits in the ledger
-- ===========================================================================
--
-- A split changes how many shares a holder has without moving money: 10-for-1
-- turns 1 share at $1,000 into 10 at $100. Until now the ledger could not say
-- so, and every route around it was wrong — a fake sale books a gain, an extra
-- "initial position" inflates net deposits — while the validator below refused
-- the one honest thing a holder then does: sell the post-split shares.
--
-- A split is ONE row:
--   transaction_type = 'split'
--   symbol           = the stock
--   quantity         = shares after   (the "10" in 10-for-1)
--   price            = shares before  (the "1"  in 10-for-1)
-- A reverse split is the same row the other way round (1-for-10 is quantity 1,
-- price 10). Two integers-or-decimals rather than one ratio, because 1-for-3
-- is not representable as a ratio in numeric(28,8) and 3 / 1 is.
--
-- No cash, no fee, no gain, cost basis unchanged; only the share count of what
-- is held AT THAT MOMENT is multiplied. Rows dated after the split are already
-- in post-split shares, because that is what the broker showed when they were
-- entered.
--
-- Additive and re-runnable: every object is dropped-if-exists or replaced, and
-- no existing row changes. A deployment of the application that predates this
-- migration never writes a split, so the two can roll out in either order.

-- ---------------------------------------------------------------------------
-- 1. The type and the shape of the row
-- ---------------------------------------------------------------------------
alter table public.portfolio_transactions
  drop constraint if exists portfolio_transactions_transaction_type_check;

alter table public.portfolio_transactions
  add constraint portfolio_transactions_transaction_type_check check (
    transaction_type in (
      'acquisition', 'disposal', 'initial_position',
      'dividend', 'deposit', 'withdrawal', 'fee', 'adjustment',
      'transfer_out', 'transfer_in',
      'buy_to_open', 'sell_to_close', 'sell_to_open', 'buy_to_close',
      'exercise', 'assignment', 'expired',
      'split'
    )
  );

-- A separate constraint rather than another branch of `portfolio_transactions_fields`,
-- so this migration does not have to restate (and risk drifting from) the
-- eight existing shapes. The existing constraint has no branch for 'split', so
-- it is widened by exactly one disjunct: "or this is a split", and this
-- constraint then says what a split must look like.
alter table public.portfolio_transactions
  drop constraint if exists portfolio_transactions_split_fields;

alter table public.portfolio_transactions
  add constraint portfolio_transactions_split_fields check (
    transaction_type <> 'split'
    or (
      symbol is not null and quantity > 0 and price > 0
      and amount is null and fee is null
      and original_currency = 'USD'
      and underlying_symbol is null and contract_symbol is null and option_kind is null and option_side is null
      and strike_price is null and expiration_date is null and multiplier is null
      and transfer_cost_basis_usd is null
    )
  );

do $$
declare
  definition text;
begin
  select pg_get_constraintdef(oid) into definition
  from pg_constraint
  where conname = 'portfolio_transactions_fields'
    and conrelid = 'public.portfolio_transactions'::regclass;
  if definition is not null and position('split' in definition) = 0 then
    execute 'alter table public.portfolio_transactions drop constraint portfolio_transactions_fields';
    execute format(
      'alter table public.portfolio_transactions add constraint portfolio_transactions_fields check ((transaction_type = %L) or (%s))',
      'split',
      regexp_replace(definition, '^CHECK \((.*)\)$', '\1')
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Which portfolios may hold one
-- ---------------------------------------------------------------------------
-- Stock and legacy portfolios hold shares; an option portfolio does not.
create or replace function public.assert_portfolio_accepts_transaction(
  target_portfolio uuid, input_type text, require_active boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare owned_portfolio public.portfolios%rowtype;
begin
  select portfolio.* into owned_portfolio
  from public.portfolios as portfolio
  where portfolio.id = target_portfolio and portfolio.user_id = (select auth.uid())
  for update;
  if not found then raise exception 'Portfolio not found' using errcode = '42501'; end if;
  if owned_portfolio.deleted_at is not null then
    raise exception 'Portfolio not found' using errcode = '42501';
  end if;
  perform public.assert_portfolio_writable(target_portfolio);
  if require_active and owned_portfolio.archived_at is not null then
    raise exception 'Archived portfolio cannot receive new transactions' using errcode = '23514';
  end if;
  if owned_portfolio.portfolio_type = 'STOCK' and input_type not in (
    'acquisition', 'disposal', 'initial_position', 'dividend',
    'deposit', 'withdrawal', 'fee', 'adjustment', 'transfer_out', 'transfer_in',
    'split'
  ) then
    raise exception 'Stock portfolio does not accept option transactions' using errcode = '23514';
  end if;
  if owned_portfolio.portfolio_type = 'OPTION' and input_type not in (
    'deposit', 'withdrawal', 'fee', 'adjustment', 'transfer_out', 'transfer_in',
    'buy_to_open', 'sell_to_close', 'sell_to_open', 'buy_to_close',
    'exercise', 'assignment', 'expired'
  ) then
    raise exception 'Option portfolio does not accept stock transactions' using errcode = '23514';
  end if;
end;
$$;
revoke all on function public.assert_portfolio_accepts_transaction(uuid,text,boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The invariant checker learns splits
-- ---------------------------------------------------------------------------
-- Identical to the asset-transfer release except for the one `split` branch:
-- the balance held at that moment is multiplied by after/before, and a split of
-- something not held is refused (it would be a no-op that reads like a fact).
create or replace function public.assert_portfolio_ledger_valid(target_portfolio uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  row_record record;
  equity_balances jsonb := '{}'::jsonb;
  option_balances jsonb := '{}'::jsonb;
  available numeric(28,8);
  option_available numeric(28,8);
  option_delta numeric(28,8);
  settlement_quantity numeric(28,8);
  transfer_direction numeric;
begin
  for row_record in
    select * from public.portfolio_transactions
    where portfolio_id = target_portfolio
    order by occurred_at_time asc, created_at asc, id asc
  loop
    if row_record.transaction_type in ('acquisition', 'initial_position') then
      available := coalesce((equity_balances ->> row_record.symbol)::numeric, 0);
      equity_balances := jsonb_set(equity_balances, array[row_record.symbol], to_jsonb(available + row_record.quantity));
    elsif row_record.transaction_type = 'disposal' then
      available := coalesce((equity_balances ->> row_record.symbol)::numeric, 0);
      if row_record.quantity > available then
        raise exception 'Disposal exceeds available quantity for %', row_record.symbol using errcode = '23514';
      end if;
      equity_balances := jsonb_set(equity_balances, array[row_record.symbol], to_jsonb(available - row_record.quantity));
    elsif row_record.transaction_type = 'split' then
      available := coalesce((equity_balances ->> row_record.symbol)::numeric, 0);
      if available <= 0 then
        raise exception 'Split requires a held position in %', row_record.symbol using errcode = '23514';
      end if;
      equity_balances := jsonb_set(
        equity_balances, array[row_record.symbol],
        to_jsonb(round(available * row_record.quantity / row_record.price, 8))
      );
    elsif row_record.transaction_type in ('transfer_out', 'transfer_in') and row_record.symbol is not null then
      available := coalesce((equity_balances ->> row_record.symbol)::numeric, 0);
      if row_record.transaction_type = 'transfer_out' then
        if row_record.quantity > available then
          raise exception 'Transfer exceeds available quantity for %', row_record.symbol using errcode = '23514';
        end if;
        equity_balances := jsonb_set(equity_balances, array[row_record.symbol], to_jsonb(available - row_record.quantity));
      else
        equity_balances := jsonb_set(equity_balances, array[row_record.symbol], to_jsonb(available + row_record.quantity));
      end if;
    end if;

    if row_record.transaction_type in ('exercise', 'assignment') then
      settlement_quantity := row_record.quantity * row_record.multiplier;
      available := coalesce((equity_balances ->> row_record.underlying_symbol)::numeric, 0);
      if (
        (row_record.transaction_type = 'exercise' and row_record.option_kind = 'call')
        or (row_record.transaction_type = 'assignment' and row_record.option_kind = 'put')
      ) then
        equity_balances := jsonb_set(equity_balances, array[row_record.underlying_symbol], to_jsonb(available + settlement_quantity));
      else
        if settlement_quantity > available then
          raise exception 'Option settlement exceeds available quantity for %', row_record.underlying_symbol using errcode = '23514';
        end if;
        equity_balances := jsonb_set(equity_balances, array[row_record.underlying_symbol], to_jsonb(available - settlement_quantity));
      end if;
    end if;

    if row_record.contract_symbol is not null then
      option_available := coalesce((option_balances ->> row_record.contract_symbol)::numeric, 0);
      transfer_direction := case when row_record.option_side = 'long' then 1 else -1 end;
      option_delta := case
        when row_record.transaction_type = 'buy_to_open' then row_record.quantity
        when row_record.transaction_type = 'sell_to_open' then -row_record.quantity
        when row_record.transaction_type in ('sell_to_close', 'exercise') then -row_record.quantity
        when row_record.transaction_type in ('buy_to_close', 'assignment') then row_record.quantity
        when row_record.transaction_type = 'expired' and row_record.option_side = 'long' then -row_record.quantity
        when row_record.transaction_type = 'expired' and row_record.option_side = 'short' then row_record.quantity
        when row_record.transaction_type = 'transfer_in' then transfer_direction * row_record.quantity
        when row_record.transaction_type = 'transfer_out' then -transfer_direction * row_record.quantity
        else 0
      end;
      if row_record.transaction_type = 'buy_to_open' and option_available < 0 then
        raise exception 'Cannot open a long lot while a short lot remains for %', row_record.contract_symbol using errcode = '23514';
      end if;
      if row_record.transaction_type = 'sell_to_open' and option_available > 0 then
        raise exception 'Cannot open a short lot while a long lot remains for %', row_record.contract_symbol using errcode = '23514';
      end if;
      if row_record.transaction_type = 'transfer_in'
         and option_available <> 0
         and sign(option_available) <> transfer_direction then
        raise exception 'Cannot receive a % lot while the opposite lot remains for %',
          row_record.option_side, row_record.contract_symbol using errcode = '23514';
      end if;
      if row_record.transaction_type in ('sell_to_close', 'exercise')
         or (row_record.transaction_type = 'expired' and row_record.option_side = 'long')
         or (row_record.transaction_type = 'transfer_out' and row_record.option_side = 'long') then
        if row_record.quantity > option_available then
          raise exception 'Option close exceeds available long contracts for %', row_record.contract_symbol using errcode = '23514';
        end if;
      end if;
      if row_record.transaction_type in ('buy_to_close', 'assignment')
         or (row_record.transaction_type = 'expired' and row_record.option_side = 'short')
         or (row_record.transaction_type = 'transfer_out' and row_record.option_side = 'short') then
        if row_record.quantity > -option_available then
          raise exception 'Option close exceeds available short contracts for %', row_record.contract_symbol using errcode = '23514';
        end if;
      end if;
      option_balances := jsonb_set(option_balances, array[row_record.contract_symbol], to_jsonb(option_available + option_delta));
    end if;
  end loop;
end;
$$;

revoke all on function public.assert_portfolio_ledger_valid(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. "How many shares are open?" stops being a plain sum
-- ---------------------------------------------------------------------------
-- A split multiplies what came before it, so the answer is a replay in ledger
-- order, the same order the checker above walks. Same signature, same
-- grants, so `transfer_portfolio_assets` reads it unchanged.
create or replace function public.portfolio_open_equity_quantity(
  input_portfolio_id uuid, input_symbol text
)
returns numeric
language plpgsql
stable
security definer set search_path = ''
as $$
declare
  entry record;
  balance numeric(28,8) := 0;
begin
  for entry in
    select transaction_type, symbol, underlying_symbol, option_kind, quantity, price, multiplier
    from public.portfolio_transactions
    where portfolio_id = input_portfolio_id
      and (symbol = input_symbol or underlying_symbol = input_symbol)
    order by occurred_at_time asc, created_at asc, id asc
  loop
    balance := balance + case
      when entry.transaction_type in ('acquisition', 'initial_position', 'transfer_in') and entry.symbol = input_symbol
        then entry.quantity
      when entry.transaction_type in ('disposal', 'transfer_out') and entry.symbol = input_symbol
        then -entry.quantity
      when entry.transaction_type = 'split' and entry.symbol = input_symbol
        then round(balance * entry.quantity / entry.price, 8) - balance
      when entry.transaction_type = 'exercise' and entry.underlying_symbol = input_symbol and entry.option_kind = 'call'
        then entry.quantity * entry.multiplier
      when entry.transaction_type = 'exercise' and entry.underlying_symbol = input_symbol and entry.option_kind = 'put'
        then -entry.quantity * entry.multiplier
      when entry.transaction_type = 'assignment' and entry.underlying_symbol = input_symbol and entry.option_kind = 'put'
        then entry.quantity * entry.multiplier
      when entry.transaction_type = 'assignment' and entry.underlying_symbol = input_symbol and entry.option_kind = 'call'
        then -entry.quantity * entry.multiplier
      else 0
    end;
  end loop;
  return balance;
end;
$$;

revoke all on function public.portfolio_open_equity_quantity(uuid, text) from public, anon, authenticated;
