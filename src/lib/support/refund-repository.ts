import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BillingInvoiceStatus,
  BillingPlanKey,
  Database,
  RefundRequestReason,
  RefundRequestStatus,
} from '@/src/types/database';
import { refundDeadlineFrom } from '@/src/lib/billing/refund-window';
import type { Page, SupportAttachmentRef, SupportThreadMessage, ThreadAuditEntry } from './ticket-repository';
import {
  LIST_PAGE_SIZE, parseListCursor, THREAD_ATTACHMENT_WINDOW, THREAD_MESSAGE_WINDOW,
} from './ticket-repository';

/**
 * Reading refund requests and the purchases they point at.
 *
 * The invoice list comes from `list_my_billing_invoices()` — a sanitized
 * projection that returns *our* uuid for each purchase and no provider
 * identifier at all. That is what makes "pick the payment you want refunded" a
 * safe question to put in a form: the value the browser sends back is
 * meaningless against any account but its own, so a tampered submission fails
 * the ownership lookup rather than reaching somebody else's invoice.
 *
 * Everything runs through the caller's session. The operator console uses the
 * same functions and is admitted by the admin arm of the same policies.
 */

export interface BillingInvoiceView {
  invoiceRef: string;
  planKey: BillingPlanKey | null;
  status: BillingInvoiceStatus;
  amountPaidMinor: number;
  amountRefundedMinor: number;
  currency: string;
  periodStart: string | null;
  periodEnd: string | null;
  issuedAt: string | null;
  paidAt: string | null;
  /** The most recent request against this purchase, if there is one. */
  refundRequestStatus: RefundRequestStatus | null;
  /**
   * `paidAt + 7 days`, derived inside the database. `null` for an invoice with
   * no confirmed payment — there is nothing to refund and so no deadline.
   */
  refundDeadlineAt: string | null;
  /**
   * The database's clock at the moment this row was read.
   *
   * It travels with the deadline because the deadline is meaningless without
   * it: a browser comparing `refundDeadlineAt` to its own clock is comparing it
   * to a number the reader can change. Every surface that renders a remaining
   * time passes this as `now`.
   */
  databaseNow: string;
}

export interface RefundRequestSummary {
  id: string;
  reference: string;
  userId: string;
  invoiceRef: string | null;
  status: RefundRequestStatus;
  reasonCategory: RefundRequestReason;
  amountMinor: number | null;
  currency: string | null;
  tierSnapshot: string;
  createdAt: string;
  updatedAt: string;
  refundedAt: string | null;
}

export interface RefundRequestDetail extends RefundRequestSummary {
  details: string;
  messages: SupportThreadMessage[];
  attachments: SupportAttachmentRef[];
  hasOlderMessages: boolean;
  hasMoreAttachments: boolean;
}

const REQUEST_COLUMNS =
  'id, reference, user_id, invoice_ref, status, reason_category, details, amount_minor, currency, tier_snapshot, created_at, updated_at, refunded_at';

/** Exactly the columns `REQUEST_COLUMNS` selects — see the note in the ticket repository. */
type RequestRow = Pick<
  Database['public']['Tables']['refund_requests']['Row'],
  | 'id' | 'reference' | 'user_id' | 'invoice_ref' | 'status' | 'reason_category'
  | 'details' | 'amount_minor' | 'currency' | 'tier_snapshot'
  | 'created_at' | 'updated_at' | 'refunded_at'
>;

function toSummary(row: RequestRow): RefundRequestSummary {
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    invoiceRef: row.invoice_ref,
    status: row.status,
    reasonCategory: row.reason_category,
    amountMinor: row.amount_minor,
    currency: row.currency,
    tierSnapshot: row.tier_snapshot,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    refundedAt: row.refunded_at,
  };
}

/**
 * The reader's own purchases.
 *
 * Returns an empty list rather than throwing when the projection is missing,
 * which is the state of a deployment whose database has not been migrated yet:
 * deploys are not atomic, and a subscription page that 500s for the minute in
 * between is worse than one that shows no history for it.
 */
export async function listMyBillingInvoices(
  client: SupabaseClient<Database>,
): Promise<BillingInvoiceView[]> {
  const { data, error } = await client.rpc('list_my_billing_invoices');
  if (error) {
    if (isMissingSchema(error)) return [];
    throw error;
  }
  return (data ?? []).map((row) => ({
    invoiceRef: row.invoice_ref,
    planKey: row.plan_key,
    status: row.status,
    amountPaidMinor: row.amount_paid_minor,
    amountRefundedMinor: row.amount_refunded_minor,
    currency: row.currency,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    issuedAt: row.issued_at,
    paidAt: row.paid_at,
    refundRequestStatus: row.refund_request_status,
    /*
     * Falls back to deriving the deadline here when the projection predates the
     * column, which is the state of a deployment between the code deploy and the
     * migration. The rule is the same one the database applies, and the source
     * timestamp is still the provider-confirmed `paid_at` either way — so the
     * fallback narrows nobody's window and invents nobody's.
     */
    refundDeadlineAt: row.refund_deadline_at ?? refundDeadlineFrom(row.paid_at),
    databaseNow: row.database_now,
  }));
}

function isMissingSchema(error: { code?: string } | null): boolean {
  return error?.code === '42P01'
    || error?.code === '42703'
    || error?.code === 'PGRST202'
    || error?.code === 'PGRST204'
    || error?.code === 'PGRST205';
}

export async function listMyRefundRequests(
  client: SupabaseClient<Database>,
  limit = LIST_PAGE_SIZE,
): Promise<RefundRequestSummary[]> {
  return (await listMyRefundRequestsPage(client, { limit })).items;
}

/**
 * Keyset pages ordered `created_at desc, id desc`. The cursor reuses the
 * ticket list's `<iso>|<uuid>` shape; here the timestamp is `created_at`.
 */
function refundCursorFilter(before: string | null | undefined): string | null {
  const cursor = parseListCursor(before);
  return cursor
    ? `created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id})`
    : null;
}

function toRefundPage(rows: RefundRequestSummary[], limit: number): Page<RefundRequestSummary> {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > limit && last ? `${last.createdAt}|${last.id}` : null,
  };
}

export async function listMyRefundRequestsPage(
  client: SupabaseClient<Database>,
  options: { before?: string | null; limit?: number } = {},
): Promise<Page<RefundRequestSummary>> {
  const limit = Math.min(Math.max(options.limit ?? LIST_PAGE_SIZE, 1), 100);
  let request = client
    .from('refund_requests')
    .select(REQUEST_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);
  const cursor = refundCursorFilter(options.before);
  if (cursor) request = request.or(cursor);
  const { data, error } = await request;
  if (error) {
    if (isMissingSchema(error)) return { items: [], nextCursor: null };
    throw error;
  }
  return toRefundPage((data ?? []).map(toSummary), limit);
}

export interface AdminRefundFilter {
  query?: string | null;
  status?: RefundRequestStatus | null;
  limit?: number;
  before?: string | null;
}

export async function listRefundRequestsForAdmin(
  client: SupabaseClient<Database>,
  filter: AdminRefundFilter = {},
): Promise<RefundRequestSummary[]> {
  return (await listRefundRequestsForAdminPage(client, filter)).items;
}

export async function listRefundRequestsForAdminPage(
  client: SupabaseClient<Database>,
  filter: AdminRefundFilter = {},
): Promise<Page<RefundRequestSummary>> {
  const limit = Math.min(Math.max(filter.limit ?? LIST_PAGE_SIZE, 1), 100);
  let request = client
    .from('refund_requests')
    .select(REQUEST_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);
  const cursor = refundCursorFilter(filter.before);
  if (cursor) request = request.or(cursor);

  if (filter.status) request = request.eq('status', filter.status);

  const needle = filter.query?.trim().replace(/[,()*]/g, ' ').trim();
  if (needle) request = request.ilike('reference', `%${needle}%`);

  const { data, error } = await request;
  if (error) throw error;
  return toRefundPage((data ?? []).map(toSummary), limit);
}

export async function readRefundRequest(
  client: SupabaseClient<Database>,
  requestId: string,
  options: { includeInternal?: boolean } = {},
): Promise<RefundRequestDetail | null> {
  const { data: request, error } = await client
    .from('refund_requests')
    .select(REQUEST_COLUMNS)
    .eq('id', requestId)
    .maybeSingle();
  if (error) throw error;
  if (!request) return null;

  let messageRequest = client
    .from('support_thread_messages')
    .select('id, author_role, body, is_internal, created_at')
    .eq('refund_request_id', requestId)
    // Newest window, reversed for display — see `readTicket`.
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(THREAD_MESSAGE_WINDOW + 1);
  if (!options.includeInternal) messageRequest = messageRequest.eq('is_internal', false);

  const [messages, attachments] = await Promise.all([
    messageRequest,
    client
      .from('support_attachments')
      .select('id, storage_path, mime_type, size_bytes, created_at')
      .eq('refund_request_id', requestId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(THREAD_ATTACHMENT_WINDOW + 1),
  ]);
  if (messages.error) throw messages.error;
  if (attachments.error) throw attachments.error;

  const messageRows = messages.data ?? [];
  const attachmentRows = attachments.data ?? [];

  return {
    ...toSummary(request),
    details: request.details,
    hasOlderMessages: messageRows.length > THREAD_MESSAGE_WINDOW,
    hasMoreAttachments: attachmentRows.length > THREAD_ATTACHMENT_WINDOW,
    messages: messageRows.slice(0, THREAD_MESSAGE_WINDOW).reverse().map((row) => ({
      id: row.id,
      authorRole: row.author_role,
      body: row.body,
      isInternal: row.is_internal,
      createdAt: row.created_at,
    })),
    attachments: attachmentRows.slice(0, THREAD_ATTACHMENT_WINDOW).reverse().map((row) => ({
      id: row.id,
      storagePath: row.storage_path,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      createdAt: row.created_at,
    })),
  };
}

/** The audit trail for one refund request. See `readTicketAudit` for why. */
export async function readRefundAudit(
  client: SupabaseClient<Database>,
  requestId: string,
  limit = 50,
): Promise<ThreadAuditEntry[] | null> {
  try {
    const { data, error } = await client.rpc('admin_thread_audit', {
      input_ticket_id: null,
      input_refund_request_id: requestId,
      input_limit: limit,
    });
    if (error) throw error;
    return (data ?? []).map((row) => ({
      id: row.event_id,
      actorRole: row.actor_role,
      action: row.action,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      createdAt: row.created_at,
    }));
  } catch {
    return null; // Unread, which is not the same as nothing recorded.
  }
}
