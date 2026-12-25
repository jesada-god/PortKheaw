import { Search } from 'lucide-react';
import { OpsPage, OpsUnread } from '@/src/components/admin/ops/OpsPage';
import { TicketList } from '@/src/components/support/TicketList';
import { Button } from '@/src/components/ui/Button';
import { Input } from '@/src/components/ui/Input';
import { Select } from '@/src/components/ui/Select';
import { createClient } from '@/src/lib/supabase/server';
import { listTicketsForAdminPage } from '@/src/lib/support/ticket-repository';
import { OlderPageLink } from '@/src/components/support/OlderPageLink';
import { TICKET_STATUS_LABEL } from '@/src/lib/support/presentation';
import type { SupportTicketStatus } from '@/src/types/database';
import { requireAdminPage } from '@/src/lib/admin/admin-guard';

export const dynamic = 'force-dynamic';

const STATUSES = Object.keys(TICKET_STATUS_LABEL) as SupportTicketStatus[];

/**
 * The ticket queue.
 *
 * Reads through the operator's own session, so the admin arm of the
 * `support_tickets` policy is what admits it. A non-operator running the exact
 * same query would see only their own tickets — which is the failure mode worth
 * having if a guard is ever missed upstream.
 */
export default async function AdminSupportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The gate, before anything is read. See `admin-guard.ts`: a layout cannot
  // stop this page from rendering, so the page stops itself.
  await requireAdminPage();
  const params = await searchParams;
  const query = typeof params.q === 'string' ? params.q : '';
  const status = typeof params.status === 'string' && STATUSES.includes(params.status as SupportTicketStatus)
    ? params.status as SupportTicketStatus
    : null;

  const before = typeof params.before === 'string' ? params.before : null;

  const supabase = await createClient();
  // `null` is "could not be read", which must never be drawn as "nothing here".
  let tickets: Awaited<ReturnType<typeof listTicketsForAdminPage>>['items'] | null = null;
  let nextCursor: string | null = null;
  if (supabase) {
    try {
      const page = await listTicketsForAdminPage(supabase, { query, status, before });
      tickets = page.items;
      nextCursor = page.nextCursor;
    } catch {
      tickets = null;
    }
  }

  return (
    <OpsPage title="เรื่องที่ผู้ใช้แจ้ง" subtitle="ค้นหา ตอบกลับ และเปลี่ยนสถานะ">
      <div className="ops-stack">
        <form method="get" className="flex min-w-0 flex-col gap-2 sm:flex-row">
          <Input
            name="q"
            defaultValue={query}
            placeholder="หมายเลขเรื่องหรือหัวข้อ"
            aria-label="ค้นหาเรื่อง"
            className="min-w-0 flex-1"
          />
          <div className="w-full sm:w-44">
            <Select name="status" defaultValue={status ?? ''} aria-label="กรองตามสถานะ">
              <option value="">ทุกสถานะ</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>{TICKET_STATUS_LABEL[value]}</option>
              ))}
            </Select>
          </div>
          <Button type="submit" className="shrink-0">
            <Search aria-hidden="true" size={16} className="mr-2" />
            ค้นหา
          </Button>
        </form>

        {tickets ? (
          <TicketList
            tickets={tickets}
            hrefBase="/admin/support"
            emptyMessage="ไม่มีเรื่องที่ตรงกับเงื่อนไขนี้"
          />
        ) : <OpsUnread what="เรื่องที่ผู้ใช้แจ้ง" />}
        <OlderPageLink
          basePath="/admin/support"
          nextCursor={nextCursor}
          params={{ q: query, status }}
          paged={Boolean(before)}
        />
      </div>
    </OpsPage>
  );
}
