import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), assurance: vi.fn(), limit: vi.fn(), load: vi.fn(), client: vi.fn(), week: vi.fn() }));
vi.mock('@/src/lib/subscription/account-access', () => ({ requireAdmin: mocks.admin }));
vi.mock('@/src/lib/security/admin-assurance-server', () => ({ requireAdminAssurance: mocks.assurance }));
vi.mock('@/src/lib/security/rate-limit', () => ({ consumeRateLimit: mocks.limit, resolveClientAddress: async () => null }));
vi.mock('@/src/lib/supabase/server', () => ({ createClient: mocks.client }));
vi.mock('@/src/lib/ops/live', () => ({ loadOpsLive: mocks.load }));

vi.mock('@/src/lib/ops/store', () => ({ readOpsWeek: mocks.week }));

import { GET } from './route';

const ask = (query = '') => GET(new NextRequest(`https://app.test/admin/live${query}`));
beforeEach(() => {
  mocks.admin.mockReset().mockResolvedValue({ userId: 'u' });
  mocks.assurance.mockReset().mockResolvedValue({});
  mocks.limit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.client.mockReset().mockResolvedValue({});
  mocks.load.mockReset().mockResolvedValue({ lastId: 9 });
  mocks.week.mockReset().mockResolvedValue({ state: 'missing' });
});

describe('GET /admin/live', () => {
  it('gives somebody who is not an operator a bare 404 and reads nothing', async () => {
    mocks.admin.mockRejectedValue(new Error('ADMIN_REQUIRED'));
    const response = await ask();
    expect([response.status, await response.text()]).toEqual([404, '']);
    expect((await ask('?view=week')).status).toBe(404);
    expect(mocks.week).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('wants the second factor and keeps to its own limit', async () => {
    mocks.assurance.mockRejectedValueOnce(new Error('AAL2_REQUIRED'));
    expect((await ask()).status).toBe(403);
    mocks.limit.mockResolvedValue({ allowed: false, retryAfterSeconds: 7 });
    const limited = await ask();
    expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '7']);
    expect(mocks.limit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ scope: 'admin.live', userId: 'u' }));
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('asks only for what is newer, and ignores anything that is not a number', async () => {
    expect((await ask('?after=42')).headers.get('cache-control')).toContain('no-store');
    await ask('?after=1;drop');
    expect(mocks.load.mock.calls.map((call) => call[1])).toEqual([42, null]);
  });
  it('answers the week by itself, without the five-second read', async () => {
    expect(await (await ask('?view=week')).json()).toEqual({ state: 'missing' });
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('says it is unavailable when the read breaks, without a reason', async () => {
    mocks.load.mockRejectedValue(new Error('secret detail'));
    const response = await ask();
    expect([response.status, await response.text()]).toEqual([503, '{"error":"unavailable"}']);
  });
});
