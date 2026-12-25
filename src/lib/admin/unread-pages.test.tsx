import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * No console page may turn a failed read into an answer.
 *
 * Every database read below fails. A page that then says "none", "0" or
 * "normal" is telling the operator something nobody checked.
 */

const REFUSED = { data: null, count: null, error: { code: '57014', message: 'timeout' } };
const failing: unknown = new Proxy({}, {
  get: (_target, key) => key === 'then' ? (resolve: (value: unknown) => void) => resolve(REFUSED) : () => failing,
});
const client = {
  from: () => failing,
  rpc: async () => REFUSED,
  auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
};

vi.mock('server-only', () => ({}));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}), usePathname: () => '/admin', notFound: () => { throw new Error('404'); } }));
vi.mock('@/src/lib/admin/admin-guard', () => ({ requireAdminPage: async () => ({ userId: 'operator' }) }));
vi.mock('@/src/lib/supabase/server', () => ({ createClient: async () => client }));
vi.mock('@/src/lib/monitoring/report', () => ({ captureServerError: () => undefined }));
vi.mock('@/src/lib/security/admin-assurance-server', () => ({ resolveAdminAssurance: async () => ({ satisfied: true, fresh: true, requirement: 'satisfied' }) }));
vi.mock('@/src/lib/security/rate-limit', async (original) => ({ ...await original<object>(), consumeRateLimit: async () => ({ allowed: true }), resolveClientAddress: async () => null }));
vi.mock('@/src/components/admin/AdminSecurityControl', () => ({ AdminSecurityControl: () => null }));
vi.mock('@/src/components/admin/AdminPinControl', () => ({ AdminPinSettings: () => null }));
vi.mock('@/src/components/admin/ops/OpsMonitor', () => ({ OpsGlance: () => null }));

type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>;
const html = async (page: Promise<{ default: unknown }>, params: Record<string, string> = {}) =>
  renderToStaticMarkup(await ((await page).default as Page)({ searchParams: Promise.resolve(params) }));

// Compiling seven pages is slow on a busy machine and is not what a case times.
beforeAll(async () => {
  await Promise.all([
    import('@/app/admin/page'), import('@/app/admin/support/page'), import('@/app/admin/refunds/page'), import('@/app/admin/billing/page'),
    import('@/app/admin/system/page'), import('@/app/admin/security/page'), import('@/app/admin/beta/page'),
  ]);
}, 60_000);

describe('a console page whose reads all fail', () => {
  it('does not say there is no support ticket or refund request', async () => {
    const support = await html(import('@/app/admin/support/page'));
    expect(support).toContain('อ่านเรื่องที่ผู้ใช้แจ้งไม่สำเร็จ');
    expect(support).not.toContain('ไม่มีเรื่อง');
    const refunds = await html(import('@/app/admin/refunds/page'));
    expect(refunds).toContain('อ่านคำขอคืนเงินไม่สำเร็จ');
    expect(refunds).not.toContain('ไม่มีคำขอ');
  });

  it('does not say billing is clean, or that an account does not exist', async () => {
    const page = await html(import('@/app/admin/billing/page'), { q: 'someone' });
    expect(page).toContain('อ่านรายการที่ต้องตรวจสอบไม่สำเร็จ');
    expect(page).toContain('ค้นหาบัญชีไม่สำเร็จ');
    expect(page).not.toMatch(/\(0\)|ไม่มีรายการค้าง|ไม่พบบัญชี/);
  });

  it('does not say the app is open or the console is not locked down', async () => {
    expect(await html(import('@/app/admin/system/page'))).toContain('⚪</span>อ่านสถานะไม่ได้');
    expect(await html(import('@/app/admin/security/page'))).toContain('⚪</span>อ่านสถานะไม่ได้');
  });

  it('does not name a rollout stage or count invitations', async () => {
    const page = await html(import('@/app/admin/beta/page'));
    expect(page).toContain('อ่านสถานะการเปิดใช้งานไม่สำเร็จ');
    expect(page).not.toMatch(/>0<|>กำลังใช้งาน<|ยังไม่มีผู้ได้รับเชิญ|ไม่รับคำเชิญเพิ่ม/);
  });

  it('does not say nothing is waiting on the landing page', async () => {
    const page = await html(import('@/app/admin/page'));
    expect(page).toContain('อ่านจำนวนเรื่องค้างไม่ได้');
    expect(page).not.toMatch(/ไม่มีเรื่องค้าง|ยังไม่มีความเคลื่อนไหว|ยังไม่มีการกระทำ/);
  });

  it('leaves the menu numbers unknown rather than zero', async () => {
    const { loadOpsCounts } = await import('@/src/lib/ops/counts');
    expect(await loadOpsCounts()).toEqual({ support: null, refunds: null, billing: null });
  });
});
