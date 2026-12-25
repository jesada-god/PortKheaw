import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_FACTOR_MAX_AGE_SECONDS, ADMIN_PIN_MAX_AGE_SECONDS, applyFactorAge, decideAssurance, sessionIdFromToken,
} from './admin-assurance';
import {
  describePinProblem, deviceHasPin, devicePinMatches, sealDevicePin, sealUnlock, unlockedAt,
} from './admin-pin';

const NOW = 2_000_000_000;
const PAST_CAP = NOW - ADMIN_FACTOR_MAX_AGE_SECONDS - 1;
const aal2 = decideAssurance({ isAdmin: true, currentLevel: 'aal2', hasVerifiedFactor: true });

beforeEach(() => { vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'server-key'); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('the device PIN', () => {
  it('matches only the same PIN and the same account', async () => {
    const cookie = await sealDevicePin('u1', '482915');
    expect(await devicePinMatches(cookie, 'u1', '482915')).toBe(true);
    expect(await devicePinMatches(cookie, 'u1', '482916')).toBe(false);
    expect(await devicePinMatches(cookie, 'u2', '482915')).toBe(false);
    expect(await deviceHasPin(cookie, 'u1')).toBe(true);
    expect(await deviceHasPin(cookie, 'u2')).toBe(false);
  });

  it('is not in the cookie, and the same PIN never looks the same twice', async () => {
    const cookie = (await sealDevicePin('u1', '482915'))!;
    expect(Buffer.from(cookie.split('.')[0], 'base64url').toString()).not.toContain('482915');
    expect(await sealDevicePin('u1', '482915')).not.toBe(cookie);
  });

  it('refuses a forged, edited or foreign cookie', async () => {
    const cookie = (await sealDevicePin('u1', '482915'))!;
    const [body, signature] = cookie.split('.');
    const edited = Buffer.from(JSON.stringify({ u: 'u2', salt: 'a', digest: 'b' })).toString('base64url');
    for (const bad of [undefined, '', 'x', `${edited}.${signature}`, `${body}.AAAA`, `${body}.%%%`, `${cookie}.x`]) {
      expect(await deviceHasPin(bad, 'u1')).toBe(false);
      expect(await deviceHasPin(bad, 'u2')).toBe(false);
    }
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'another-key');
    expect(await devicePinMatches(cookie, 'u1', '482915')).toBe(false);
  });

  it('does not exist on a server with no key', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    expect(await sealDevicePin('u1', '482915')).toBeNull();
    expect(await sealUnlock('u1', 's1', NOW)).toBeNull();
  });

  it('refuses the PINs people guess first', () => {
    for (const weak of ['12345', '1234567', 'abcdef', '000000', '123456', '654321', '567890', '121212', '123123']) {
      expect(`${weak}: ${describePinProblem(weak) !== null}`).toBe(`${weak}: true`);
    }
    expect(describePinProblem('482915')).toBeNull();
  });
});

describe('an unlock', () => {
  it('counts for one account in one session', async () => {
    const cookie = await sealUnlock('u1', 's1', NOW);
    expect(await unlockedAt(cookie, 'u1', 's1')).toBe(NOW);
    expect(await unlockedAt(cookie, 'u1', 's2')).toBeNull();
    expect(await unlockedAt(cookie, 'u2', 's1')).toBeNull();
    expect(await unlockedAt(cookie, 'u1', null)).toBeNull();
  });

  it('cannot be replaced by the device cookie', async () => {
    expect(await unlockedAt(await sealDevicePin('u1', '482915'), 'u1', 's1')).toBeNull();
  });

  it('reopens a console locked by age, without making the factor fresh', () => {
    expect(applyFactorAge(aal2, PAST_CAP, NOW)).toMatchObject({ satisfied: false, pinEligible: true });
    expect(applyFactorAge(aal2, PAST_CAP, NOW, NOW - 60)).toMatchObject({ satisfied: true, fresh: false });
  });

  it('expires like the factor does, and is not believed from the future', () => {
    expect(applyFactorAge(aal2, PAST_CAP - 99, NOW, PAST_CAP).satisfied).toBe(false);
    expect(applyFactorAge(aal2, PAST_CAP, NOW, NOW + 60).satisfied).toBe(false);
  });

  it('stops working once the app has not been used for the PIN window', () => {
    const state = applyFactorAge(aal2, NOW - ADMIN_PIN_MAX_AGE_SECONDS - 1, NOW, NOW);
    expect(state).toMatchObject({ satisfied: false, pinEligible: false });
  });

  it('never stands in for a factor that was not presented', () => {
    const aal1 = decideAssurance({ isAdmin: true, currentLevel: 'aal1', hasVerifiedFactor: true });
    const state = applyFactorAge(aal1, PAST_CAP, NOW, NOW);
    expect(state.satisfied).toBe(false);
    expect(state.pinEligible).toBeFalsy();
  });

  it('reads the session from the token', () => {
    const token = `x.${Buffer.from(JSON.stringify({ session_id: 's1' })).toString('base64url')}.y`;
    expect(sessionIdFromToken(token)).toBe('s1');
    expect(sessionIdFromToken('garbage')).toBeNull();
    expect(sessionIdFromToken(null)).toBeNull();
  });
});
