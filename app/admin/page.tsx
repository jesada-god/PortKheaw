import type { CSSProperties } from 'react';
import Link from 'next/link';
import {
  ChevronRight, ExternalLink, LifeBuoy, ReceiptText, Search, Wallet, Wrench, type LucideIcon,
} from 'lucide-react';
import { AuditFeed } from '@/src/components/admin/ops/AuditFeed';
import { OpsGlance } from '@/src/components/admin/ops/OpsMonitor';
import { OpsEmpty, OpsPage } from '@/src/components/admin/ops/OpsPage';
import { StatusChip } from '@/src/components/support/StatusChip';
import { Input } from '@/src/components/ui/Input';
import { Button } from '@/src/components/ui/Button';
import { Select } from '@/src/components/ui/Select';
import { createClient } from '@/src/lib/supabase/server';
import { billingPlans, isBillingPlanKey } from '@/src/lib/billing/billing-plans';
import { getBillingConfig } from '@/src/lib/billing/billing-server';
import { clientEnv } from '@/src/config/env/client';
import {
  loadAuditFeed, loadDashboardOverview, recordEmailReveal, loadMaintenanceState, loadRecentActivity, totalFrom,
  withinAdminSearchLimit,
} from '@/src/lib/admin/admin-repository';
import {
  ACTIVITY_KIND_LABEL, DASHBOARD_RANGE_LABEL, activityKinds, dashboardRanges,
  formatCount, formatMinorAsBaht, normalizeActivityKind, resolveDashboardPeriod,
  resolvePagination, totalPages,
} from '@/src/lib/admin/dashboard-presentation';
import { maskAccountRef, maskEmail, maskIdentifier } from '@/src/lib/admin/masking';
import {
  stripeInvoiceUrl, supabaseAccountUrl, supabaseProjectRef,
} from '@/src/lib/admin/console-links';
import { requireAdminPage } from '@/src/lib/admin/admin-guard';
import { loadOpsLive } from '@/src/lib/ops/live';

/**
 * The operator dashboard.
 *
 * This is the console's landing page and its only overview — the destinations
 * below it are the same three that were here before, plus the rollout. Adding a
 * second "dashboard" route beside this one would have meant two pages competing
 * to be the place an operator starts.
 *
 * Everything on it comes from `security definer` projections that check
 * `is_platform_admin` inside the database, called through the operator's own
 * session. The layout above already refused a non-operator; the database refuses
 * again, which is the boundary.
 *
 * Two rules about what is rendered:
 *
 *   * **Mailboxes are masked by default.** `?reveal=1` un-masks them for one
 *     page view, because an operator matching a support ticket to a payment
 *     genuinely needs the address. It is a deliberate act, and it is visible on
 *     screen while it is in force.
 *   * **Provider identifiers are masked always** — there is no reveal. The full
 *     value exists only inside an `href` to the provider's own dashboard, which
 *     grants nothing without the operator's own session there.
 */
export const dynamic = 'force-dynamic';

const DATE_FORMAT = new Intl.DateTimeFormat('th-TH', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok',
});

function when(value: string | null): string {
  if (!value) return '—';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? DATE_FORMAT.format(new Date(timestamp)) : '—';
}

const ACTIVITY_TONE = {
  payment: 'positive', cancellation: 'neutral', refund: 'waiting', dispute: 'negative',
} as const;

const PAGE_SIZE = 20;

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The gate, before anything is read. See `admin-guard.ts`: a layout cannot
  // stop this page from rendering, so the page stops itself.
  await requireAdminPage();
  const params = await searchParams;
  const single = (key: string): string | undefined =>
    typeof params[key] === 'string' ? params[key] : undefined;

  const period = resolveDashboardPeriod({
    range: single('range'),
    from: single('from'),
    to: single('to'),
    now: new Date(),
  });
  const kind = normalizeActivityKind(single('kind'));
  const query = single('q')?.trim() ?? '';
  const { page, offset } = resolvePagination({ page: single('page'), pageSize: PAGE_SIZE });

  const supabase = await createClient();
  if (!supabase) return <Unavailable />;
  // Written down before a single address is read. When it cannot be, they stay masked.
  const reveal = single('reveal') === '1' && await recordEmailReveal(supabase);

  /*
   * Searches are bounded; a plain dashboard render is not. An operator
   * refreshing the overview must never be rate limited out of the incident they
   * came to look at, and the overview is a fixed set of aggregates rather than a
   * query somebody can point anywhere.
   */
  const { data: { user } } = await supabase.auth.getUser();
  const searchAllowed = query
    ? await withinAdminSearchLimit(supabase, user?.id ?? null)
    : true;

  const [overview, activity, audit, maintenance, live] = await Promise.all([
    loadDashboardOverview(supabase, period),
    searchAllowed
      ? loadRecentActivity(supabase, { kind, query: query || null, limit: PAGE_SIZE, offset })
      : Promise.resolve({ data: [], unavailable: false }),
    loadAuditFeed(supabase, { limit: 8, offset: 0 }),
    loadMaintenanceState(supabase),
    loadOpsLive(supabase, null),
  ]);

  const stats = overview.data;
  const providerMode = getBillingConfig()?.providerMode === 'live' ? 'live' : 'test';
  const projectRef = supabaseProjectRef(clientEnv.NEXT_PUBLIC_SUPABASE_URL);
  const activityTotal = totalFrom(activity.data);
  const pages = totalPages(activityTotal, PAGE_SIZE);

  /** Keeps the other filters intact while one of them changes. */
  const link = (next: Record<string, string | undefined>): string => {
    const search = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      range: period.range,
      from: period.range === 'custom' ? period.from : undefined,
      to: period.range === 'custom' ? period.to : undefined,
      kind,
      q: query || undefined,
      page: String(page),
      reveal: reveal ? '1' : undefined,
      ...next,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value && !(key === 'page' && value === '1')) search.set(key, value);
    }
    const encoded = search.toString();
    return encoded ? `/admin?${encoded}` : '/admin';
  };

  /*
   * What is waiting for a person, worst first. A row that has nothing waiting is
   * not drawn, so an empty list is itself the answer.
   */
  const down = maintenance.data?.maintenance_enabled === true;
  const tasks: Task[] = [
    { href: '/admin/system', icon: Wrench, title: down ? 'กำลังปิดปรับปรุงแอป' : 'อ่านสถานะแอปไม่สำเร็จ', note: down ? 'ผู้ใช้ทั่วไปเห็นหน้าแจ้งปรับปรุง' : 'กดเพื่อเปิดหน้าจัดการ', show: down || maintenance.unavailable, bad: down },
    ...(stats ? [
      { href: '/admin/billing', icon: Wallet, title: 'แจ้งเตือนการชำระเงินล้มเหลวถาวร', note: 'ต้องตรวจทีละรายการ', count: stats.dead_letter_webhooks, bad: true },
      { href: '/admin/billing', icon: Wallet, title: 'ยอดเงินที่ยังไม่ตรงกัน', note: stats.critical_reconciliation_issues ? `วิกฤต ${formatCount(stats.critical_reconciliation_issues)} รายการ` : 'ไม่มีรายการวิกฤต', count: stats.open_reconciliation_issues, bad: stats.critical_reconciliation_issues > 0 },
      { href: '/admin/support', icon: LifeBuoy, title: 'เรื่องที่ผู้ใช้แจ้ง', note: 'รอตอบหรือกำลังดำเนินการ', count: stats.open_tickets },
      { href: '/admin/refunds', icon: ReceiptText, title: 'คำขอคืนเงิน', note: 'รอตรวจสอบหรือรอจ่าย', count: stats.open_refund_requests },
      { href: '/admin/billing', icon: Wallet, title: 'แจ้งเตือนการชำระเงินที่กำลังลองใหม่', note: 'ระบบลองเองอยู่ ยังไม่ต้องทำอะไร', count: stats.failed_webhooks },
    ] : []),
  ].filter((task) => task.show ?? (task.count ?? 0) > 0);
  const share = (value: number) => (stats?.total_users ? `${(value / stats.total_users) * 100}%` : '0%');
  const mix = stats ? [
    { label: 'ทดลองใช้', value: stats.trial_members, color: '#7ed8ff' },
    { label: 'Basic', value: stats.basic_members, color: '#6d7f75' },
    { label: 'Pro', value: stats.pro_members, color: '#1fc98b' },
    { label: 'Elite', value: stats.elite_members, color: '#d4ff00' },
  ] : [];

  return (
    <OpsPage title="ภาพรวม" subtitle="ตัวเลขจากฐานข้อมูลจริง ตามเวลาไทย">
      <div className="ops-two mt-0" data-wide="left">
        <OpsGlance first={live} />
        <section className="ops-card" data-testid="ops-tasks">
          <div className="ops-row">
            <h2 className="ops-h2">ต้องจัดการ</h2>
            {tasks.length > 0 && <span className="ops-count">{tasks.length}</span>}
          </div>
          {tasks.map((task) => (
            <Link key={task.title} href={task.href} prefetch={false} className="ops-go">
              <task.icon aria-hidden="true" size={22} />
              <div>{task.title}<small>{task.note}</small></div>
              {task.count !== undefined && <span className="ops-count" data-bad={task.bad || undefined}>{formatCount(task.count)}</span>}
              <ChevronRight aria-hidden="true" size={18} />
            </Link>
          ))}
          {tasks.length === 0 && stats && <OpsEmpty title="ไม่มีเรื่องค้าง" />}
          {!stats && <p className="ops-dim ops-gap">{overview.unavailable ? 'อ่านจำนวนเรื่องค้างไม่ได้ อาจมีเรื่องรออยู่' : 'ยังไม่มีข้อมูล'}</p>}
        </section>
      </div>

      <h2 className="ops-title">สมาชิกและรายได้</h2>
      {overview.unavailable && <ReadFailed what="ภาพรวม" />}
      {!overview.unavailable && !stats && <p className="ops-card ops-dim">ยังไม่มีข้อมูลสรุปสำหรับช่วงเวลานี้</p>}
      {stats && (
        <>
          <dl className="ops-card ops-kpi">
            <Figure label="ผู้ใช้ทั้งหมด" value={formatCount(stats.total_users)} note="บัญชีที่ยังมีอยู่ตอนนี้" />
            <Figure label="สมาชิกใหม่" value={formatCount(stats.new_members_7d)} note={`ใน 7 วัน · วันนี้ ${formatCount(stats.new_members_today)}`} />
            <Figure label="เริ่มจ่ายเงิน" value={formatCount(stats.paid_conversions_7d)} note="จ่ายครั้งแรกใน 7 วัน" />
            <Figure label="รายได้เดือนนี้" value={`฿${formatMinorAsBaht(stats.revenue_month_minor)}`} note={`วันนี้ ฿${formatMinorAsBaht(stats.revenue_today_minor)}`} />
          </dl>
          <div className="ops-two">
            <section className="ops-card">
              <h2 className="ops-h2">สมาชิกตอนนี้</h2>
              <div className="ops-mix" aria-hidden="true">
                {mix.filter((part) => part.value > 0).map((part) => <i key={part.label} style={{ width: share(part.value), background: part.color }} />)}
              </div>
              <dl className="ops-members">
                {mix.map((part) => (
                  <div key={part.label}><dt className="ops-tag" style={{ '--k': part.color } as CSSProperties}>{part.label}</dt><dd><b>{formatCount(part.value)}</b></dd></div>
                ))}
              </dl>
              <details className="ops-more ops-gap">
                <summary>การทดลองใช้และวิธีนับ</summary>
                <Lines items={[
                  { label: 'เริ่มทดลองใช้ใน 7 วัน', value: formatCount(stats.trial_starts_7d) },
                  { label: 'เคยเริ่มทดลองใช้ทั้งหมด', value: formatCount(stats.trial_starts_total) },
                  { label: 'ทดลองใช้หมดอายุแล้ว (นับอยู่ใน Basic)', value: formatCount(stats.expired_trial_members) },
                  { label: 'สมาชิกใหม่ 30 วัน', value: formatCount(stats.new_members_30d) },
                ]} />
                <p className="ops-dim">4 กลุ่มรวมกันเท่ากับผู้ใช้ทั้งหมด คนที่กำลังทดลองใช้ไม่ถูกนับซ้ำใน Elite และเมื่อหมดอายุจะนับเป็น Basic ทันที</p>
              </details>
            </section>
            <section className="ops-card">
              <h2 className="ops-h2">เงินในช่วงที่เลือก</h2>
              <form method="get" className="ops-form ops-gap">
                <input type="hidden" name="kind" value={kind} />
                {query && <input type="hidden" name="q" value={query} />}
                {reveal && <input type="hidden" name="reveal" value="1" />}
                <div className="ops-grow">
                  <Select id="range" name="range" defaultValue={period.range} aria-label="ช่วงเวลา">
                    {dashboardRanges.map((value) => <option key={value} value={value}>{DASHBOARD_RANGE_LABEL[value]}</option>)}
                  </Select>
                </div>
                <Input type="date" name="from" defaultValue={period.from} aria-label="ตั้งแต่วันที่" className="ops-grow" />
                <Input type="date" name="to" defaultValue={period.to} aria-label="ถึงวันที่" className="ops-grow" />
                <button type="submit" className="ops-button">ใช้ช่วงนี้</button>
              </form>
              <div className="ops-gap">
                <Lines items={[
                  { label: `รายได้ (${stats.period_from} → ${stats.period_to})`, value: `฿${formatMinorAsBaht(stats.revenue_period_minor)}` },
                  { label: 'คืนเงิน', value: `฿${formatMinorAsBaht(stats.refunds_period_minor)}` },
                  { label: 'ค้างชำระตอนนี้', value: formatCount(stats.past_due_members), attention: stats.past_due_members > 0 },
                  { label: 'PromptPay รอชำระตอนนี้', value: formatCount(stats.promptpay_pending), attention: stats.promptpay_pending > 0 },
                ]} />
              </div>
              <p className="ops-dim">นับเฉพาะใบแจ้งหนี้ที่จ่ายแล้ว และหักยอดที่คืนเงินแล้ว</p>
            </section>
          </div>
        </>
      )}

      <h2 className="ops-title">ล่าสุด</h2>
      <section className="ops-card">
        <div className="ops-stack">
          <h2 className="ops-h2">ความเคลื่อนไหวของสมาชิก{activityTotal > 0 ? ` (${formatCount(activityTotal)})` : ''}</h2>
          <form method="get" className="flex min-w-0 flex-col gap-2 sm:flex-row">
            <input type="hidden" name="range" value={period.range} />
            {period.range === 'custom' && (
              <>
                <input type="hidden" name="from" value={period.from} />
                <input type="hidden" name="to" value={period.to} />
              </>
            )}
            {reveal && <input type="hidden" name="reveal" value="1" />}
            <Select name="kind" defaultValue={kind} aria-label="ประเภทรายการ" className="shrink-0 sm:w-44">
              {activityKinds.map((value) => (
                <option key={value} value={value}>{ACTIVITY_KIND_LABEL[value]}</option>
              ))}
            </Select>
            <Input
              name="q"
              defaultValue={query}
              placeholder="อีเมล user id หรือแพ็กเกจ"
              aria-label="ค้นหารายการ"
              className="min-w-0 flex-1"
            />
            <Button type="submit" className="shrink-0">
              <Search aria-hidden="true" size={16} className="mr-2" />
              ค้นหา
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            <span>อีเมลถูกปิดบังไว้เป็นค่าเริ่มต้น</span>
            <Link
              href={link({ reveal: reveal ? undefined : '1' })}
              prefetch={false}
              className="underline underline-offset-4 hover:text-[var(--text)]"
            >
              {reveal ? 'ปิดบังอีเมลอีกครั้ง' : 'แสดงอีเมลเต็มชั่วคราว'}
            </Link>
            {reveal && <StatusChip label="กำลังแสดงอีเมลเต็ม" tone="waiting" />}
            {!reveal && single('reveal') === '1' && <span role="alert" className="ops-bad">บันทึกการเปิดดูไม่สำเร็จ จึงยังปิดบังอีเมลไว้</span>}
          </div>

          {activity.unavailable && <ReadFailed what="ความเคลื่อนไหว" />}

          {!searchAllowed && (
            <p className="rounded-xl border border-[var(--border-strong)] p-4 text-sm text-[var(--text)]">
              ค้นหาถี่เกินไป กรุณารอสักครู่แล้วค้นหาอีกครั้ง (ตัวเลขสรุปด้านบนยังเป็นข้อมูลล่าสุด)
            </p>
          )}

          {searchAllowed && !activity.unavailable && activity.data.length === 0 && (
            <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-4 text-sm text-[var(--text-muted)]">
              {query ? 'ไม่พบรายการที่ตรงกับคำค้นนี้' : 'ยังไม่มีความเคลื่อนไหวที่บันทึกไว้'}
            </p>
          )}

          {activity.data.length > 0 && (
            <div>
              <table className="ops-table">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-[var(--text)]">
                    <th scope="col" className="px-3 py-2 font-medium">ประเภท</th>
                    <th scope="col" className="px-3 py-2 font-medium">บัญชี</th>
                    <th scope="col" className="px-3 py-2 font-medium">แพ็กเกจ</th>
                    <th scope="col" className="px-3 py-2 font-medium">สถานะ</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">จำนวน (บาท)</th>
                    <th scope="col" className="px-3 py-2 font-medium">เวลา</th>
                    <th scope="col" className="px-3 py-2 font-medium">อ้างอิง</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.data.map((row, index) => {
                    const invoiceUrl = stripeInvoiceUrl(providerMode, row.provider_ref);
                    const accountUrl = supabaseAccountUrl(projectRef, row.user_id);
                    return (
                      <tr
                        key={`${row.activity_kind}-${row.user_id}-${row.occurred_at}-${index}`}
                        className="border-b border-[var(--border)] last:border-0"
                      >
                        <td data-l="ประเภท" className="px-3 py-2">
                          <StatusChip
                            label={ACTIVITY_KIND_LABEL[row.activity_kind]}
                            tone={ACTIVITY_TONE[row.activity_kind]}
                          />
                        </td>
                        <td data-l="บัญชี" className="max-w-[14rem] px-3 py-2">
                          <span className="block truncate text-[var(--text)]">
                            {reveal ? row.email ?? maskAccountRef(row.user_id) : maskEmail(row.email)}
                          </span>
                          {accountUrl && (
                            <a
                              href={accountUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text)]"
                            >
                              {maskAccountRef(row.user_id)}
                              <ExternalLink aria-hidden="true" size={11} />
                            </a>
                          )}
                        </td>
                        <td data-l="แพ็กเกจ" className="px-3 py-2 text-[var(--text-muted)]">
                          {isBillingPlanKey(row.plan_key)
                            ? billingPlans[row.plan_key].name
                            : row.plan_key ?? '—'}
                        </td>
                        <td data-l="สถานะ" className="px-3 py-2 text-[var(--text-muted)]">{row.status}</td>
                        <td data-l="จำนวน (บาท)" className="px-3 py-2 text-right tabular-nums text-[var(--text-muted)]">
                          {row.amount_minor ? formatMinorAsBaht(row.amount_minor, row.currency) : '—'}
                        </td>
                        <td data-l="เวลา" className="whitespace-nowrap px-3 py-2 text-[var(--text-muted)]">
                          {when(row.occurred_at)}
                        </td>
                        <td data-l="อ้างอิง" className="px-3 py-2 text-[var(--text-muted)]">
                          {/*
                            The label is always masked. The full identifier exists
                            only inside this href, which opens the provider's own
                            dashboard and grants nothing without a session there.
                          */}
                          {invoiceUrl ? (
                            <a
                              href={invoiceUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-[var(--text)]"
                            >
                              {maskIdentifier(row.provider_ref)}
                              <ExternalLink aria-hidden="true" size={11} />
                            </a>
                          ) : (
                            maskIdentifier(row.provider_ref)
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {pages > 1 && (
            <nav className="flex items-center justify-between gap-2 text-sm" aria-label="แบ่งหน้า">
              <Link
                href={link({ page: String(Math.max(1, page - 1)) })}
                aria-disabled={page <= 1}
                className={`min-h-11 inline-flex items-center rounded-xl border border-[var(--border-strong)] px-4 ${page <= 1 ? 'pointer-events-none opacity-40' : 'hover:bg-[var(--surface-hover)]'}`}
              >
                ก่อนหน้า
              </Link>
              <span className="text-xs text-[var(--text-muted)]">หน้า {page} จาก {pages}</span>
              <Link
                href={link({ page: String(Math.min(pages, page + 1)) })}
                aria-disabled={page >= pages}
                className={`min-h-11 inline-flex items-center rounded-xl border border-[var(--border-strong)] px-4 ${page >= pages ? 'pointer-events-none opacity-40' : 'hover:bg-[var(--surface-hover)]'}`}
              >
                ถัดไป
              </Link>
            </nav>
          )}
        </div>
      </section>

      <section className="ops-card ops-gap">
        <div className="ops-row">
          <h2 className="ops-h2">ผู้ดูแลทำอะไรไป</h2>
          <Link href="/admin/audit" prefetch={false} className="ops-button">ดูทั้งหมด</Link>
        </div>
        {audit.unavailable && <ReadFailed what="ประวัติผู้ดูแล" />}
        {!audit.unavailable && audit.data.length === 0 && <p className="ops-dim ops-gap">ยังไม่มีการกระทำที่บันทึกไว้</p>}
        <AuditFeed rows={audit.data} />
      </section>
    </OpsPage>
  );
}

interface Task { href: string; icon: LucideIcon; title: string; note: string; count?: number; bad?: boolean; show?: boolean }

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return <div><dt><span>{label}</span></dt><dd><b>{value}</b><small>{note}</small></dd></div>;
}

function Lines({ items }: { items: readonly { label: string; value: string; attention?: boolean }[] }) {
  return (
    <dl>
      {items.map((item) => (
        <div key={item.label} className="ops-line"><dt>{item.label}</dt><dd className={`ops-num ${item.attention ? 'ops-warn' : ''}`}>{item.value}</dd></div>
      ))}
    </dl>
  );
}

function ReadFailed({ what }: { what: string }) {
  return <p className="ops-card ops-bad" role="alert">อ่าน{what}ไม่สำเร็จ กรุณาโหลดหน้านี้ใหม่</p>;
}

function Unavailable() {
  return <OpsPage title="ภาพรวม"><ReadFailed what="ข้อมูล" /></OpsPage>;
}
