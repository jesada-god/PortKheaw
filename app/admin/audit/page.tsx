import Link from 'next/link';
import { AuditFeed } from '@/src/components/admin/ops/AuditFeed';
import { OpsEmpty, OpsPage } from '@/src/components/admin/ops/OpsPage';
import { requireAdminPage } from '@/src/lib/admin/admin-guard';
import { loadAuditFeed, totalFrom } from '@/src/lib/admin/admin-repository';
import { resolvePagination, totalPages } from '@/src/lib/admin/dashboard-presentation';
import { createClient } from '@/src/lib/supabase/server';

/** Everything operators changed, a page at a time. Read only, and never a full account id. */
export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The gate, before anything is read. See `admin-guard.ts`.
  await requireAdminPage();
  const params = await searchParams;
  const { page, offset } = resolvePagination({ page: typeof params.page === 'string' ? params.page : undefined, pageSize: PAGE_SIZE });
  const client = await createClient();
  const feed = client ? await loadAuditFeed(client, { limit: PAGE_SIZE, offset }) : { data: [], unavailable: true };
  const pages = totalPages(totalFrom(feed.data), PAGE_SIZE);

  return (
    <OpsPage title="ประวัติผู้ดูแล" subtitle="ทุกการแก้ไขที่ผู้ดูแลทำในระบบ">
      <section className="ops-card">
        {feed.unavailable ? <p className="ops-bad">อ่านประวัติไม่สำเร็จ กรุณาลองใหม่</p>
          : feed.data.length ? <AuditFeed rows={feed.data} /> : <OpsEmpty title="ยังไม่มีการกระทำที่บันทึกไว้" />}
      </section>
      {(pages > 1 || page > 1) && (
        <nav className="ops-row ops-gap" aria-label="แบ่งหน้า">
          {page > 1 ? <Link className="ops-button" prefetch={false} href={`/admin/audit?page=${page - 1}`}>ใหม่กว่า</Link> : <span />}
          <span className="ops-dim">หน้า {page}{pages > 1 ? ` จาก ${pages}` : ''}</span>
          {page < pages ? <Link className="ops-button" prefetch={false} href={`/admin/audit?page=${page + 1}`}>เก่ากว่า</Link> : <span />}
        </nav>
      )}
    </OpsPage>
  );
}
