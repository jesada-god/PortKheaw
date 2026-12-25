import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
  assurance: {} as Record<string, unknown>,
  limit: { allowed: true, remaining: 7, retryAfterSeconds: 0, unavailable: false },
  lockdown: false,
  isAdmin: true,
}));
const requireAdminMutation = vi.hoisted(() => vi.fn());
const consumeRateLimit = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { value: state.cookies.get(name) } : undefined),
    set: (name: string, value: string, options: { httpOnly: boolean }) => {
      if (!options.httpOnly) throw new Error('readable by scripts');
      state.cookies.set(name, value);
    },
    delete: (name: string) => { state.cookies.delete(name); },
  }),
}));
vi.mock('@/src/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getSession: async () => ({
        data: { session: { access_token: `x.${Buffer.from('{"session_id":"s1"}').toString('base64url')}.y` } },
      }),
    },
  }),
}));
vi.mock('@/src/lib/subscription/account-access', () => ({
  requireAdmin: async () => {
    if (!state.isAdmin) throw new Error('ADMIN_REQUIRED');
    return { userId: 'u1' };
  },
}));
vi.mock('@/src/lib/security/admin-assurance-server', () => ({
  ASSURANCE_DENIAL_MESSAGE: 'app needed',
  isAssuranceRequiredError: (cause: Error) => cause.message === 'AAL2_REQUIRED',
  requireAdminMutation,
  resolveAdminAssurance: async () => state.assurance,
}));
vi.mock('@/src/lib/security/lockdown-server', () => ({
  LOCKDOWN_DENIAL_MESSAGE: 'locked down',
  isSecurityLockdownError: (cause: Error) => cause.message === 'SECURITY_LOCKDOWN',
  assertMutationAllowed: async () => { if (state.lockdown) throw new Error('SECURITY_LOCKDOWN'); },
}));
vi.mock('@/src/lib/security/rate-limit', () => ({ consumeRateLimit }));
vi.mock('@/src/lib/security/security-audit', () => ({ recordSecurityEvent: record }));

import { ADMIN_UNLOCK_COOKIE, unlockedAt } from '@/src/lib/security/admin-pin';
import { removeAdminPinAction, setAdminPinAction, unlockWithPinAction } from './pin-actions';

const unlocked = async () => (await unlockedAt(state.cookies.get(ADMIN_UNLOCK_COOKIE), 'u1', 's1')) !== null;

beforeEach(async () => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'server-key');
  vi.clearAllMocks();
  state.cookies.clear();
  state.assurance = { satisfied: false, pinEligible: true };
  state.limit = { allowed: true, remaining: 7, retryAfterSeconds: 0, unavailable: false };
  state.lockdown = false;
  state.isAdmin = true;
  requireAdminMutation.mockResolvedValue({ userId: 'u1' });
  consumeRateLimit.mockImplementation(async () => state.limit);
  await setAdminPinAction('482915');
});

describe('setting the PIN', () => {
  it('needs the app, recently', async () => {
    expect(requireAdminMutation).toHaveBeenCalledWith({ stepUp: true });
    state.cookies.clear();
    requireAdminMutation.mockRejectedValue(new Error('AAL2_REQUIRED'));
    expect(await setAdminPinAction('482915')).toMatchObject({ ok: false, useApp: true });
    expect(state.cookies.size).toBe(0);
  });

  it('refuses a weak one', async () => {
    state.cookies.clear();
    expect((await setAdminPinAction('123456')).ok).toBe(false);
    expect(state.cookies.size).toBe(0);
  });
});

describe('unlocking', () => {
  it('opens with the right PIN', async () => {
    expect(await unlockWithPinAction('482915')).toEqual({ ok: true });
    expect(await unlocked()).toBe(true);
  });

  it('counts a wrong one, records it and says what is left', async () => {
    const result = await unlockWithPinAction('482916');
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('7') });
    expect(consumeRateLimit).toHaveBeenCalledWith(null, { scope: 'admin.pin', userId: 'u1' });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ targetRef: 'admin-pin', outcome: 'denied' }));
    expect(await unlocked()).toBe(false);
  });

  it.each([
    ['out of tries', () => { state.limit = { ...state.limit, allowed: false }; }],
    ['the counter is unreachable', () => { state.limit = { ...state.limit, unavailable: true }; }],
    ['the app was never used in this session', () => { state.assurance = { satisfied: false }; }],
    ['the lockdown is on', () => { state.lockdown = true; }],
    ['the caller is not an operator', () => { state.isAdmin = false; }],
    ['this device has no PIN', () => { state.cookies.clear(); }],
  ])('refuses the right PIN when %s', async (_name, arrange) => {
    arrange();
    expect((await unlockWithPinAction('482915')).ok).toBe(false);
    expect(await unlocked()).toBe(false);
  });
});

it('removing the PIN also ends the unlock it gave', async () => {
  await unlockWithPinAction('482915');
  expect(await removeAdminPinAction()).toEqual({ ok: true });
  expect(state.cookies.size).toBe(0);
});
