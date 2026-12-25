import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/src/lib/supabase/server', () => ({ createClient: async () => state.client }));
vi.mock('@/src/lib/ops/record', () => ({ recordOpsEvent: vi.fn() }));
import { GET, PUT } from './route';

const upsert = vi.fn();
const signIn = (user: { id: string } | null) => {
  state.client = {
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => ({
      upsert,
      select: () => ({ eq: () => ({
        limit: async () => ({ data: [{ key: 'theme', value: 'cosmic' }], error: null }),
        maybeSingle: async () => ({ data: table === 'user_settings' ? { language: 'en' } : null, error: null }),
      }) }),
    }),
  };
};
const put = (body: unknown) => PUT(new Request('http://x/api/account-state', { method: 'PUT', body: JSON.stringify(body) }));
beforeEach(() => { upsert.mockReset().mockResolvedValue({ error: null }); signIn({ id: 'me' }); });

it('answers only a signed-in reader', async () => {
  signIn(null);
  expect((await GET()).status).toBe(401);
  expect((await put({ items: [{ key: 'theme', value: 'cosmic' }] })).status).toBe(401);
  expect(upsert).not.toHaveBeenCalled();
});
it('reads values and language, never cached', async () => {
  const response = await GET();
  expect(await response.json()).toEqual({ data: { items: [{ key: 'theme', value: 'cosmic' }], language: 'en' } });
  expect(response.headers.get('cache-control')).toContain('no-store');
});
it('writes to the session’s own account, whatever the body says', async () => {
  expect((await put({ items: [{ key: 'theme', value: null, user_id: 'other' }] })).status).toBe(200);
  expect(upsert.mock.calls[0][0]).toEqual([expect.objectContaining({ user_id: 'me', key: 'theme', value: null })]);
});
it('refuses what it cannot keep, and says so when trying again may help', async () => {
  expect((await put({ items: [{ key: 'No Good', value: 1 }] })).status).toBe(400);
  expect((await put({ items: [] })).status).toBe(400);
  expect((await put({ items: [{ key: 'chart', value: 'x'.repeat(200_001) }] })).status).toBe(413);
  upsert.mockResolvedValue({ error: { code: '23514' } });
  expect((await put({ items: [{ key: 'chart', value: 1 }] })).status).toBe(400);
  upsert.mockResolvedValue({ error: { code: '42P01' } });
  expect((await put({ items: [{ key: 'chart', value: 1 }] })).status).toBe(503);
});
