import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Database,
  SupportAuthorRole,
  SupportTicketCategory,
  SupportTicketStatus,
} from '@/src/types/database';

/**
 * Reading tickets.
 *
 * Everything here runs through the **reader's own session**, never the service
 * role, so row-level security is what decides visibility rather than a `where`
 * clause this file could get wrong. The same functions serve the operator
 * console: an administrator's session satisfies the admin arm of the same
 * policies, so there is one query path and one place for the rules to live.
 *
 * The one thing the caller must still get right is `includeInternal`, which
 * decides whether operator notes are *requested*. The policy already hides them
 * from a non-operator, so this is the second lock, not the only one.
 */

export interface SupportTicketSummary {
  id: string;
  reference: string;
  userId: string;
  category: SupportTicketCategory;
  subject: string;
  status: SupportTicketStatus;
  tierSnapshot: string;
  createdAt: string;
  updatedAt: string;
  lastAdminReplyAt: string | null;
  lastUserReplyAt: string | null;
}

export interface SupportThreadMessage {
  id: string;
  authorRole: SupportAuthorRole;
  body: string;
  isInternal: boolean;
  createdAt: string;
}

export interface SupportAttachmentRef {
  id: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface SupportTicketDetail extends SupportTicketSummary {
  description: string;
  messages: SupportThreadMessage[];
  attachments: SupportAttachmentRef[];
  /** Older messages exist beyond the loaded window (the newest are always loaded). */
  hasOlderMessages: boolean;
  /** More attachments exist beyond the loaded window. */
  hasMoreAttachments: boolean;
}

/** Thread window sizes. The NEWEST rows are loaded, so a reply just sent is always visible. */
export const THREAD_MESSAGE_WINDOW = 200;
export const THREAD_ATTACHMENT_WINDOW = 50;
export const LIST_PAGE_SIZE = 50;

/**
 * Keyset cursor for lists ordered by `updated_at desc, id desc`. Encoded as
 * `<iso>|<uuid>` and validated, so a hand-edited URL cannot inject a filter.
 */
export function parseListCursor(value: string | null | undefined): { at: string; id: string } | null {
  if (!value) return null;
  const [at, id] = value.split('|');
  if (!at || !id || !Number.isFinite(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { at: new Date(at).toISOString(), id };
}

export function listCursorOf(row: { updatedAt: string; id: string }): string {
  return `${row.updatedAt}|${row.id}`;
}

export interface Page<T> {
  items: T[];
  /** Pass back as `before` to read the next (older) page; null when there is none. */
  nextCursor: string | null;
}

const TICKET_COLUMNS =
  'id, reference, user_id, category, subject, description, status, tier_snapshot, created_at, updated_at, last_admin_reply_at, last_user_reply_at';

/**
 * Exactly the columns `TICKET_COLUMNS` selects.
 *
 * Narrower than the table's `Row` on purpose: typing the mapper against the full
 * row would compile against columns the query does not fetch, and the first one
 * somebody read would be `undefined` at runtime with nothing to catch it.
 */
type TicketRow = Pick<
  Database['public']['Tables']['support_tickets']['Row'],
  | 'id' | 'reference' | 'user_id' | 'category' | 'subject' | 'description'
  | 'status' | 'tier_snapshot' | 'created_at' | 'updated_at'
  | 'last_admin_reply_at' | 'last_user_reply_at'
>;

function toSummary(row: TicketRow): SupportTicketSummary {
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    category: row.category,
    subject: row.subject,
    status: row.status,
    tierSnapshot: row.tier_snapshot,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAdminReplyAt: row.last_admin_reply_at,
    lastUserReplyAt: row.last_user_reply_at,
  };
}

/** The signed-in reader's own tickets. RLS makes "own" true by construction. */
export async function listMyTickets(
  client: SupabaseClient<Database>,
  limit = LIST_PAGE_SIZE,
): Promise<SupportTicketSummary[]> {
  return (await listMyTicketsPage(client, { limit })).items;
}

/** One page of the reader's tickets, newest activity first, with a cursor to the next. */
export async function listMyTicketsPage(
  client: SupabaseClient<Database>,
  options: { before?: string | null; limit?: number } = {},
): Promise<Page<SupportTicketSummary>> {
  const limit = Math.min(Math.max(options.limit ?? LIST_PAGE_SIZE, 1), 100);
  let request = client
    .from('support_tickets')
    .select(TICKET_COLUMNS)
    .order('updated_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);
  const cursor = parseListCursor(options.before);
  if (cursor) {
    request = request.or(`updated_at.lt.${cursor.at},and(updated_at.eq.${cursor.at},id.lt.${cursor.id})`);
  }
  const { data, error } = await request;
  if (error) throw error;
  return toPage((data ?? []).map(toSummary), limit);
}

function toPage(rows: SupportTicketSummary[], limit: number): Page<SupportTicketSummary> {
  const items = rows.slice(0, limit);
  return {
    items,
    nextCursor: rows.length > limit && items.length > 0 ? listCursorOf(items[items.length - 1]) : null,
  };
}

export interface AdminTicketFilter {
  query?: string | null;
  status?: SupportTicketStatus | null;
  limit?: number;
  /** Cursor from a previous page's `nextCursor`. */
  before?: string | null;
}

/**
 * The operator queue.
 *
 * Reachable only by a session the ticket policy admits as an administrator; a
 * non-operator running the identical query sees their own rows and nothing more,
 * which is the failure mode we want if a guard is ever missed upstream.
 */
export async function listTicketsForAdmin(
  client: SupabaseClient<Database>,
  filter: AdminTicketFilter = {},
): Promise<SupportTicketSummary[]> {
  return (await listTicketsForAdminPage(client, filter)).items;
}

export async function listTicketsForAdminPage(
  client: SupabaseClient<Database>,
  filter: AdminTicketFilter = {},
): Promise<Page<SupportTicketSummary>> {
  const limit = Math.min(Math.max(filter.limit ?? LIST_PAGE_SIZE, 1), 100);
  let request = client
    .from('support_tickets')
    .select(TICKET_COLUMNS)
    .order('updated_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  const cursor = parseListCursor(filter.before);
  if (cursor) {
    request = request.or(`updated_at.lt.${cursor.at},and(updated_at.eq.${cursor.at},id.lt.${cursor.id})`);
  }

  if (filter.status) request = request.eq('status', filter.status);

  const needle = filter.query?.trim();
  if (needle) {
    // Reference or subject. Commas and parentheses would break PostgREST's `or`
    // grammar, so they are stripped rather than escaped.
    const safe = needle.replace(/[,()*]/g, ' ').trim();
    if (safe) request = request.or(`reference.ilike.%${safe}%,subject.ilike.%${safe}%`);
  }

  const { data, error } = await request;
  if (error) throw error;
  return toPage((data ?? []).map(toSummary), limit);
}

/**
 * One ticket with its thread.
 *
 * `includeInternal` is the operator's private margin. When false the internal
 * rows are filtered out of the *query* as well as being invisible to the policy,
 * so a page that forgets to check cannot render one.
 */
export async function readTicket(
  client: SupabaseClient<Database>,
  ticketId: string,
  options: { includeInternal?: boolean } = {},
): Promise<SupportTicketDetail | null> {
  const { data: ticket, error } = await client
    .from('support_tickets')
    .select(TICKET_COLUMNS)
    .eq('id', ticketId)
    .maybeSingle();
  if (error) throw error;
  if (!ticket) return null;

  let messageRequest = client
    .from('support_thread_messages')
    .select('id, author_role, body, is_internal, created_at')
    .eq('ticket_id', ticketId)
    // Newest window first, reversed below for display. Oldest-first with a
    // limit used to cut off exactly the messages just sent once a thread grew
    // past the limit, so a fresh reply looked like it had not been saved.
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(THREAD_MESSAGE_WINDOW + 1);
  if (!options.includeInternal) messageRequest = messageRequest.eq('is_internal', false);

  const [messages, attachments] = await Promise.all([
    messageRequest,
    client
      .from('support_attachments')
      .select('id, storage_path, mime_type, size_bytes, created_at')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(THREAD_ATTACHMENT_WINDOW + 1),
  ]);
  if (messages.error) throw messages.error;
  if (attachments.error) throw attachments.error;

  const messageRows = messages.data ?? [];
  const attachmentRows = attachments.data ?? [];

  return {
    ...toSummary(ticket),
    description: ticket.description,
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

export interface ThreadAuditEntry {
  id: number;
  actorRole: SupportAuthorRole;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
}

/**
 * The audit trail for one ticket.
 *
 * Read through `admin_thread_audit`, not the table: `support_audit_events` is
 * granted to nobody at all, which is deliberate — an audit log is evidence
 * about a record rather than part of it. The routine checks the operator role
 * inside the database and returns a narrow projection.
 *
 * A failure yields an empty list rather than taking the page down. The audit is
 * a panel at the bottom of a console screen; the ticket above it is what the
 * operator came for.
 */
export async function readTicketAudit(
  client: SupabaseClient<Database>,
  ticketId: string,
  limit = 50,
): Promise<ThreadAuditEntry[] | null> {
  try {
    const { data, error } = await client.rpc('admin_thread_audit', {
      input_ticket_id: ticketId,
      input_refund_request_id: null,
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
