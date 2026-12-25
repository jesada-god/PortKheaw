import { notFound } from 'next/navigation';
import { OpsPage, OpsUnread } from '@/src/components/admin/ops/OpsPage';
import { TicketStatusControl } from '@/src/components/admin/TicketStatusControl';
import { ReplyForm } from '@/src/components/support/ReplyForm';
import { StatusChip } from '@/src/components/support/StatusChip';
import { TicketList } from '@/src/components/support/TicketList';
import { ThreadView } from '@/src/components/support/ThreadView';
import { adminReplyToTicketAction } from '@/app/support/actions';
import { createClient } from '@/src/lib/supabase/server';
import { listTicketsForAdminPage, readTicket, readTicketAudit } from '@/src/lib/support/ticket-repository';
import {
  SUPPORT_CATEGORY_LABEL,
  TICKET_STATUS_LABEL,
  ticketStatusTone,
} from '@/src/lib/support/presentation';
import { actionText } from '@/src/lib/ops/audit-text';
import { requireAdminPage } from '@/src/lib/admin/admin-guard';

export const dynamic = 'force-dynamic';

const DATE_FORMAT = new Intl.DateTimeFormat('th-TH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Bangkok',
});

function when(value: string | null): string {
  if (!value) return '—';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? DATE_FORMAT.format(new Date(timestamp)) : '—';
}

/**
 * One ticket, as an operator sees it.
 *
 * This is the only surface in the product that passes `includeInternal`, and the
 * only one that renders the audit trail. Both are reached through the operator's
 * own session, so the admin arm of the row-level policies is what permits them —
 * the page does not hold a privileged client.
 */
export default async function AdminTicketPage({ params }: { params: Promise<{ id: string }> }) {
  // The gate, before anything is read. See `admin-guard.ts`: a layout cannot
  // stop this page from rendering, so the page stops itself.
  await requireAdminPage();
  const { id } = await params;
  const supabase = await createClient();
  if (!supabase) notFound();

  const ticket = await readTicket(supabase, id, { includeInternal: true });
  if (!ticket) notFound();
  const [audit, queue] = await Promise.all([
    readTicketAudit(supabase, id),
    listTicketsForAdminPage(supabase, {}).then((page) => page.items, () => null),
  ]);

  return (
    <OpsPage title={ticket.subject} subtitle={`${ticket.reference} · ${SUPPORT_CATEGORY_LABEL[ticket.category]}`} back={{ href: '/admin/support', label: 'เรื่องทั้งหมด' }}>
      <div className="ops-split" data-detail>
        {queue ? <TicketList tickets={queue} hrefBase="/admin/support" emptyMessage="ไม่มีเรื่อง" /> : <OpsUnread what="รายการทั้งหมด" />}
        <div className="ops-stack">
        <section className="min-w-0 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow)] sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip
              label={TICKET_STATUS_LABEL[ticket.status]}
              tone={ticketStatusTone(ticket.status)}
            />
            <span className="text-xs text-[var(--text-muted)]">
              แพ็กเกจตอนแจ้ง: {ticket.tierSnapshot} · แจ้งเมื่อ {when(ticket.createdAt)}
            </span>
          </div>
          <TicketStatusControl ticketId={ticket.id} current={ticket.status} />
        </section>

        <ThreadView
          opening={{ body: ticket.description, createdAt: ticket.createdAt }}
          messages={ticket.messages}
          attachments={ticket.attachments}
          hasOlderMessages={ticket.hasOlderMessages}
          hasMoreAttachments={ticket.hasMoreAttachments}
          ownLabel="ผู้ใช้"
        />

        <section className="min-w-0 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow)] sm:p-5">
          <h2 className="text-sm font-semibold text-[var(--text)]">ตอบกลับหรือบันทึกภายใน</h2>
          <ReplyForm
            action={adminReplyToTicketAction}
            idField="ticketId"
            idValue={ticket.id}
            placeholder="ข้อความถึงผู้ใช้ หรือบันทึกภายในสำหรับทีมงาน"
            submitLabel="บันทึกข้อความ"
            internalToggle
          />
        </section>

        <section className="min-w-0 space-y-3">
          <h2 className="text-sm font-semibold text-[var(--text)]">บันทึกการตรวจสอบ</h2>
          {!audit && <OpsUnread what="บันทึกการตรวจสอบ" />}
          {audit?.length === 0 && <p className="ops-dim">ยังไม่มีการกระทำที่บันทึกไว้</p>}
          <ul className="min-w-0 divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] empty:hidden">
            {audit?.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate text-[var(--text)]">{actionText(entry.action)}</span>
                <span className="shrink-0 text-xs text-[var(--text-muted)]">
                  {entry.actorRole}
                  {entry.fromStatus || entry.toStatus
                    ? ` · ${entry.fromStatus ?? '—'} → ${entry.toStatus ?? '—'}`
                    : ''}
                </span>
                <span className="shrink-0 text-xs text-[var(--text-muted)]">{when(entry.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
        </div>
      </div>
    </OpsPage>
  );
}
