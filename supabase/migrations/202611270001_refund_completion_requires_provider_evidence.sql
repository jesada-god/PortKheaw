begin;

-- N7. "Refunded" must be backed by the provider's own record.
--
-- STATUS: NOT YET APPLIED
-- VERIFIED: 2026-12-22, by reading this repository only; no hosted project was probed.
-- QUEUE: 202608310004, 202609200001, 202609200002, 202609200003, 202609200004, 202611260001, 202611270001
--
-- `admin_set_refund_request_status` accepted any non-empty completion
-- reference, so a request could be marked as paid out — and the reader told
-- their money was returned — with nothing having moved at the provider. The
-- only trustworthy evidence is a refund event delivered by the signed webhook
-- into `billing_refund_events`.
--
-- A trigger on `refund_requests` rather than an edit to the routine, so the
-- rule also holds for any later writer. The webhook path that writes the
-- refund event in the same transaction satisfies it naturally.

create or replace function public.enforce_refund_completion_evidence()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  provider_invoice text;
begin
  if new.status <> 'refunded' or old.status = 'refunded' then
    return new;
  end if;

  if new.invoice_ref is not null then
    select invoice.invoice_id into provider_invoice
    from public.billing_invoices as invoice
    where invoice.id = new.invoice_ref;
  end if;

  if not exists (
    select 1
    from public.billing_refund_events as refund
    where refund.kind = 'refund'
      and refund.user_id = new.user_id
      and refund.amount_minor > 0
      and (provider_invoice is null or refund.invoice_id = provider_invoice)
  ) then
    raise exception 'REFUND_NOT_CONFIRMED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_refund_completion_evidence() from public, anon, authenticated;

drop trigger if exists refund_requests_completion_evidence on public.refund_requests;
create trigger refund_requests_completion_evidence
  before update of status on public.refund_requests
  for each row execute function public.enforce_refund_completion_evidence();

commit;
