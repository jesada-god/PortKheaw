import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ gate: vi.fn(), limit: vi.fn(), rpc: vi.fn() }));
class Refused extends Error { constructor(readonly kind: string) { super(kind); } }
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/src/lib/ops/live', () => ({ forgetEvidence: vi.fn() }));
vi.mock('@/src/lib/monitoring/report', () => ({ captureServerError: vi.fn() }));
vi.mock('@/src/lib/security/admin-assurance-server', () => ({
  requireAdminMutation: mocks.gate, ASSURANCE_DENIAL_MESSAGE: 'verify',
  isAssuranceRequiredError: (cause: unknown) => (cause as Refused).kind === 'assurance',
}));
vi.mock('@/src/lib/security/lockdown-server', () => ({
  LOCKDOWN_DENIAL_MESSAGE: 'locked', isSecurityLockdownError: (cause: unknown) => (cause as Refused).kind === 'lockdown',
}));
vi.mock('@/src/lib/subscription/account-access', () => ({ isAdminRequiredError: (cause: unknown) => (cause as Refused).kind === 'admin' }));
vi.mock('@/src/lib/security/rate-limit', () => ({ consumeRateLimit: mocks.limit, rateLimitMessage: () => 'wait', resolveClientAddress: async () => null }));
vi.mock('@/src/lib/supabase/server', () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));

import { retryFailedNewsAction, setAiPauseAction } from './actions';

const ID = '11111111-1111-4111-8111-111111111111';
const form = (fields: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ actionId: ID, confirm: 'yes', ...fields })) data.set(key, value);
  return data;
};
beforeEach(() => {
  mocks.gate.mockReset().mockResolvedValue({ userId: 'u' });
  mocks.limit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.rpc.mockReset().mockResolvedValue({ data: { outcome: 'queued', count: 3 }, error: null });
});

describe('the two operator buttons', () => {
  it('changes nothing for a non-operator, a missing factor, a lockdown or a spent limit', async () => {
    for (const kind of ['admin', 'assurance', 'lockdown']) {
      mocks.gate.mockRejectedValueOnce(new Refused(kind));
      expect((await retryFailedNewsAction(form())).ok).toBe(false);
    }
    mocks.limit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 9 });
    expect(await setAiPauseAction(form({ minutes: '60' }))).toEqual({ ok: false, message: 'wait' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('needs a confirmation and a well-formed press', async () => {
    expect((await retryFailedNewsAction(form({ confirm: 'no' }))).ok).toBe(false);
    expect((await retryFailedNewsAction(form({ actionId: 'x' }))).ok).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('passes the press on, so the database can recognise a repeat', async () => {
    expect(await retryFailedNewsAction(form())).toMatchObject({ ok: true, message: expect.stringContaining('3 ข่าว') });
    expect(mocks.rpc).toHaveBeenCalledWith('admin_ops_retry_news', expect.objectContaining({ p_action_id: ID }));
  });
  it('refuses a length it does not offer', async () => {
    mocks.rpc.mockResolvedValue({ data: { outcome: 'invalid' }, error: null });
    expect((await setAiPauseAction(form({ minutes: '99999' }))).ok).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith('admin_ops_pause_ai', expect.objectContaining({ p_minutes: -1 }));
  });
  it('explains itself before the migration has run', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect((await retryFailedNewsAction(form())).message).toContain('SQL');
  });
});
