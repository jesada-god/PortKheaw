'use server';

import { cookies } from 'next/headers';
import { createClient } from '@/src/lib/supabase/server';
import { requireAdmin } from '@/src/lib/subscription/account-access';
import { sessionIdFromToken } from '@/src/lib/security/admin-assurance';
import {
  ASSURANCE_DENIAL_MESSAGE, isAssuranceRequiredError, requireAdminMutation, resolveAdminAssurance,
} from '@/src/lib/security/admin-assurance-server';
import {
  ADMIN_PIN_COOKIE, ADMIN_UNLOCK_COOKIE, describePinProblem, devicePinMatches, sealDevicePin, sealUnlock,
} from '@/src/lib/security/admin-pin';
import {
  assertMutationAllowed, isSecurityLockdownError, LOCKDOWN_DENIAL_MESSAGE,
} from '@/src/lib/security/lockdown-server';
import { consumeRateLimit } from '@/src/lib/security/rate-limit';
import { recordSecurityEvent } from '@/src/lib/security/security-audit';

/** The operator's quick-unlock PIN. The rules are in `admin-pin.ts`. */

export type AdminPinResult = { ok: true } | { ok: false; message: string; useApp?: boolean };

const UNAVAILABLE = 'ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
const USE_APP = 'ใช้รหัสเข้าเร็วไม่ได้ในตอนนี้ กรุณายืนยันด้วยแอปยืนยันตัวตน';
const YEAR_SECONDS = 365 * 24 * 60 * 60;

const cookieOptions = (maxAge?: number) => ({
  httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/', maxAge,
});

function refusal(cause: unknown): AdminPinResult {
  if (isAssuranceRequiredError(cause)) return { ok: false, message: ASSURANCE_DENIAL_MESSAGE, useApp: true };
  if (isSecurityLockdownError(cause)) return { ok: false, message: LOCKDOWN_DENIAL_MESSAGE, useApp: true };
  return { ok: false, message: UNAVAILABLE };
}

/** Sets or replaces this device's PIN. Needs the app within the step-up window. */
export async function setAdminPinAction(pin: string): Promise<AdminPinResult> {
  try {
    const access = await requireAdminMutation({ stepUp: true });
    const value = String(pin);
    const problem = describePinProblem(value);
    if (problem) return { ok: false, message: problem };
    const sealed = access.userId ? await sealDevicePin(access.userId, value) : null;
    if (!sealed) return { ok: false, message: UNAVAILABLE };
    (await cookies()).set(ADMIN_PIN_COOKIE, sealed, cookieOptions(YEAR_SECONDS));
    void recordSecurityEvent({
      event: 'admin.destructive.performed', targetRef: 'admin-pin:set', outcome: 'allowed', userId: access.userId,
    });
    return { ok: true };
  } catch (cause) {
    return refusal(cause);
  }
}

/** Forgets this device's PIN, and any unlock it gave. */
export async function removeAdminPinAction(): Promise<AdminPinResult> {
  try {
    await requireAdmin();
    const store = await cookies();
    store.delete(ADMIN_PIN_COOKIE);
    store.delete(ADMIN_UNLOCK_COOKIE);
    return { ok: true };
  } catch (cause) {
    return refusal(cause);
  }
}

/** Reopens a console that locked by age, in a session the app already opened. */
export async function unlockWithPinAction(pin: string): Promise<AdminPinResult> {
  try {
    const { userId } = await requireAdmin();
    const state = await resolveAdminAssurance();
    if (state.satisfied) return { ok: true };
    if (!state.pinEligible || !userId) return { ok: false, message: USE_APP, useApp: true };
    // During an incident only the app opens the console.
    await assertMutationAllowed('admin-mutation');

    /*
     * Charged before the PIN is looked at, so parallel guesses cannot share one
     * attempt. Unlike every other use of the limiter this one fails closed: the
     * count is all that makes six digits enough, and the app still works.
     */
    const limit = await consumeRateLimit(null, { scope: 'admin.pin', userId });
    if (!limit.allowed || limit.unavailable) return { ok: false, message: USE_APP, useApp: true };

    const store = await cookies();
    if (!(await devicePinMatches(store.get(ADMIN_PIN_COOKIE)?.value, userId, String(pin)))) {
      void recordSecurityEvent({
        event: 'admin.assurance.denied', targetRef: 'admin-pin', outcome: 'denied', userId,
      });
      return limit.remaining > 0
        ? { ok: false, message: `รหัสไม่ถูกต้อง ลองได้อีก ${limit.remaining} ครั้ง` }
        : { ok: false, message: USE_APP, useApp: true };
    }

    const client = await createClient();
    const session = (await client?.auth.getSession())?.data.session;
    const sessionId = sessionIdFromToken(session?.access_token);
    const sealed = sessionId ? await sealUnlock(userId, sessionId, Math.floor(Date.now() / 1000)) : null;
    if (!sealed) return { ok: false, message: USE_APP, useApp: true };
    store.set(ADMIN_UNLOCK_COOKIE, sealed, cookieOptions());
    return { ok: true };
  } catch (cause) {
    return refusal(cause);
  }
}
