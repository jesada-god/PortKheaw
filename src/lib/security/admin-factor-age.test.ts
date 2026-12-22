import { describe, expect, it } from 'vitest';
import {
  ADMIN_FACTOR_MAX_AGE_SECONDS,
  ADMIN_STEP_UP_MAX_AGE_SECONDS,
  applyFactorAge,
  decideAssurance,
  factorPresentedAtFromToken,
} from './admin-assurance';

const token = (payload: object) =>
  `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;

const satisfied = decideAssurance({ isAdmin: true, currentLevel: 'aal2', hasVerifiedFactor: true });
const NOW = 2_000_000_000;

describe('operator factor age', () => {
  it('reads the latest second-factor timestamp from amr', () => {
    expect(factorPresentedAtFromToken(token({
      amr: [{ method: 'password', timestamp: 10 }, { method: 'totp', timestamp: 42 }],
    }))).toBe(42);
    expect(factorPresentedAtFromToken(token({ amr: [{ method: 'password', timestamp: 10 }] }))).toBeNull();
    expect(factorPresentedAtFromToken('garbage')).toBeNull();
  });

  it('is fresh just after verification', () => {
    expect(applyFactorAge(satisfied, NOW - 60, NOW)).toMatchObject({ satisfied: true, fresh: true });
  });

  it('keeps the console open but refuses step-up after the step-up window', () => {
    const state = applyFactorAge(satisfied, NOW - ADMIN_STEP_UP_MAX_AGE_SECONDS - 1, NOW);
    expect(state).toMatchObject({ satisfied: true, fresh: false });
  });

  it('closes the console after the session cap and asks to verify again', () => {
    const state = applyFactorAge(satisfied, NOW - ADMIN_FACTOR_MAX_AGE_SECONDS - 1, NOW);
    expect(state).toMatchObject({ satisfied: false, requirement: 'verify', fresh: false });
  });

  it('never makes an unsatisfied operator fresh', () => {
    const aal1 = decideAssurance({ isAdmin: true, currentLevel: 'aal1', hasVerifiedFactor: true });
    expect(applyFactorAge(aal1, NOW, NOW)).toMatchObject({ satisfied: false, fresh: false });
  });
});
