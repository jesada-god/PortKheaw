/**
 * Second-factor assurance for the operator console.
 *
 * The threat this answers is narrow and specific: **a stolen ordinary session.**
 * Every other layer in this product assumes the session cookie proves who is
 * asking, and for a reader that is fine — the blast radius is their own
 * portfolio. For an operator it is not: one borrowed laptop, one leaked cookie,
 * one XSS on an unrelated page, and the console that changes roles, overrides
 * plans and takes the product offline opens with no further questions.
 *
 * So the console requires a second factor to have been used *in this session* —
 * Supabase's `aal2` — not merely to have been enrolled at some point. That
 * distinction is the whole mechanism. A stolen cookie carries `aal1`; it cannot
 * be upgraded without the factor, and the factor is not in the cookie.
 *
 * Two things this module refuses to do:
 *
 *   * **It has no bypass.** There is no environment variable, no header, no
 *     build flag and no code constant that satisfies the requirement. The only
 *     way to `aal2` is to present a factor Supabase verifies. A gate with an
 *     escape hatch is a gate with a published exploit.
 *   * **It never touches an ordinary reader.** The requirement is scoped to
 *     accounts the database calls operators, and only on operator surfaces. A
 *     Basic reader signing in has exactly the experience they had before.
 *
 * This module is pure and runtime-agnostic (no `server-only`, no Node built-in)
 * because the same decision has to be made in Edge middleware, in a Node server
 * action, and in a test.
 */

export type AssuranceLevel = 'aal1' | 'aal2';

/**
 * What the caller must do before the console will open.
 *
 *   `not-admin`  — nothing; they are not an operator and this rule is not theirs.
 *   `enroll`     — an operator with no verified factor. They must add one.
 *   `verify`     — an operator with a factor who has not used it this session.
 *   `satisfied`  — an operator at `aal2`.
 */
export type AssuranceRequirement = 'not-admin' | 'enroll' | 'verify' | 'satisfied';

export interface AssuranceInput {
  isAdmin: boolean;
  /** The `aal` claim of the access token, once that token has been verified. */
  currentLevel: AssuranceLevel | null;
  /** Whether the account has at least one factor Supabase reports as verified. */
  hasVerifiedFactor: boolean;
}

export interface AssuranceState extends AssuranceInput {
  requirement: AssuranceRequirement;
  /** True only for an operator who has actually presented a second factor. */
  satisfied: boolean;
  /**
   * True when the factor was presented recently enough for a destructive
   * action (step-up). Always false when `satisfied` is false.
   */
  fresh?: boolean;
  /**
   * True when the console locked only because of age, in a session that did
   * present a factor recently enough for the device PIN to reopen it.
   */
  pinEligible?: boolean;
}

/**
 * How long one presentation of the second factor keeps the console open, and
 * how recent it must be for a destructive action.
 *
 * `aal2` alone lasted as long as the refresh token — days — so a laptop left
 * signed in kept full operator power indefinitely. The console now asks again
 * after `ADMIN_FACTOR_MAX_AGE_SECONDS`, and the incident switches, maintenance
 * and "money moved" transitions ask again if the factor is older than
 * `ADMIN_STEP_UP_MAX_AGE_SECONDS`.
 */
export const ADMIN_FACTOR_MAX_AGE_SECONDS = 12 * 60 * 60;
export const ADMIN_STEP_UP_MAX_AGE_SECONDS = 30 * 60;

/** How long after the factor the device PIN may keep reopening the console. */
export const ADMIN_PIN_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** The session a token belongs to. Same trust rule as the readers below. */
export function sessionIdFromToken(accessToken: string | null | undefined): string | null {
  try {
    const payload = JSON.parse(base64UrlDecode((accessToken ?? '').split('.')[1])) as { session_id?: unknown };
    return typeof payload.session_id === 'string' && payload.session_id ? payload.session_id : null;
  } catch {
    return null;
  }
}

/**
 * When the second factor was last presented in this session, from the
 * token's `amr` claim (`[{ method: 'totp', timestamp }]`). Same trust rule as
 * `assuranceLevelFromToken`: only for a token already verified by the caller.
 */
export function factorPresentedAtFromToken(accessToken: string | null | undefined): number | null {
  if (!accessToken) return null;
  const segments = accessToken.split('.');
  if (segments.length < 2) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(segments[1])) as { amr?: unknown };
    if (!Array.isArray(payload.amr)) return null;
    let latest: number | null = null;
    for (const entry of payload.amr) {
      const method = (entry as { method?: unknown })?.method;
      const timestamp = (entry as { timestamp?: unknown })?.timestamp;
      if ((method === 'totp' || method === 'phone' || method === 'webauthn') && typeof timestamp === 'number') {
        latest = latest === null ? timestamp : Math.max(latest, timestamp);
      }
    }
    return latest;
  } catch {
    return null;
  }
}

/**
 * Apply the age rules to a decided state. A factor whose time cannot be read
 * is treated as not fresh, and — for the console cap — as still valid, so a
 * token shape change can never lock every operator out.
 *
 * A PIN unlock (`admin-pin.ts`) reopens a console that is past the cap for one
 * more cap's length. It never makes the factor fresh, so step-up still needs it.
 */
export function applyFactorAge(
  state: AssuranceState,
  presentedAtSeconds: number | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  pinUnlockedAtSeconds: number | null = null,
): AssuranceState {
  if (!state.satisfied) return { ...state, fresh: false };
  if (presentedAtSeconds === null) return { ...state, fresh: false };
  const age = nowSeconds - presentedAtSeconds;
  if (age > ADMIN_FACTOR_MAX_AGE_SECONDS) {
    const pinEligible = age <= ADMIN_PIN_MAX_AGE_SECONDS;
    const unlockAge = pinUnlockedAtSeconds === null ? null : nowSeconds - pinUnlockedAtSeconds;
    if (pinEligible && unlockAge !== null && unlockAge >= 0 && unlockAge <= ADMIN_FACTOR_MAX_AGE_SECONDS) {
      return { ...state, fresh: false };
    }
    return { ...state, satisfied: false, requirement: 'verify', fresh: false, pinEligible };
  }
  return { ...state, fresh: age <= ADMIN_STEP_UP_MAX_AGE_SECONDS };
}

/**
 * The decision, in one place, from three facts.
 *
 * Note what an unreadable `currentLevel` resolves to: not `aal2`. A token whose
 * assurance could not be determined is not evidence a factor was used, and the
 * console stays shut. Every failure path in every caller lands on `aal1`.
 */
export function decideAssurance(input: AssuranceInput): AssuranceState {
  if (!input.isAdmin) {
    return { ...input, requirement: 'not-admin', satisfied: false };
  }
  if (input.currentLevel === 'aal2') {
    return { ...input, requirement: 'satisfied', satisfied: true };
  }
  return {
    ...input,
    requirement: input.hasVerifiedFactor ? 'verify' : 'enroll',
    satisfied: false,
  };
}

/**
 * The `aal` claim, read out of an access token.
 *
 * This decodes; it does not verify. That is safe **only** because every caller
 * has already proved the same token authentic by calling `auth.getUser()`, which
 * checks it against the auth server. Decoding an unverified token to make a
 * security decision would be trusting the caller to state their own assurance
 * level, so the ordering in the callers is not incidental — it is the reason
 * this function is allowed to exist.
 *
 * Anything unparseable, absent, or not one of the two known levels is `aal1`,
 * never `null` and never `aal2`.
 */
export function assuranceLevelFromToken(accessToken: string | null | undefined): AssuranceLevel {
  if (!accessToken) return 'aal1';
  const segments = accessToken.split('.');
  if (segments.length < 2) return 'aal1';
  try {
    const payload = JSON.parse(base64UrlDecode(segments[1])) as { aal?: unknown };
    return payload.aal === 'aal2' ? 'aal2' : 'aal1';
  } catch {
    return 'aal1';
  }
}

/**
 * base64url → UTF-8. `atob` exists in every runtime this product targets (Edge,
 * Node 18+, jsdom) and handles the padding-free variant once the alphabet is
 * translated back.
 */
function base64UrlDecode(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Supabase's factor shape, narrowed to the two fields this decision needs. */
export interface MfaFactorLike {
  status?: string | null;
  factor_type?: string | null;
  id?: string | null;
  friendly_name?: string | null;
}

/**
 * Whether the account holds a factor that can actually be used.
 *
 * `verified` is the only status that counts. An `unverified` factor is an
 * enrollment somebody started and abandoned — treating it as a factor would mean
 * an operator who opened the enrollment page once could never finish, because
 * the console would demand they verify something they never completed.
 */
export function hasVerifiedFactor(factors: readonly MfaFactorLike[] | null | undefined): boolean {
  return (factors ?? []).some((factor) => factor.status === 'verified');
}

/**
 * The console path an operator is sent to when the requirement is unmet, and the
 * one path under `/admin` that the requirement does not apply to.
 *
 * It has to be exempt or the rule is unsatisfiable: the page where a factor is
 * enrolled and verified cannot itself demand a verified factor. It is still
 * behind the operator check — a non-operator gets the same bare 404 there as
 * anywhere else under `/admin` — so the exemption widens nothing except for
 * people who are already administrators.
 */
export const ADMIN_SECURITY_PATH = '/admin/security';

export function isAssuranceExemptAdminPath(pathname: string): boolean {
  return pathname === ADMIN_SECURITY_PATH || pathname.startsWith(`${ADMIN_SECURITY_PATH}/`);
}

/** What an operator is told when an action needs a factor they have not presented. */
export const ASSURANCE_DENIAL_MESSAGE =
  'การทำรายการนี้ต้องยืนยันตัวตนสองชั้น กรุณายืนยันที่หน้าความปลอดภัยผู้ดูแลระบบก่อน';

/**
 * The sentences an operator is shown. Deliberately plain: this is not a refusal
 * of *them*, it is a step they have to complete, and the copy should read like
 * an instruction rather than an accusation.
 */
export const ASSURANCE_COPY: Readonly<Record<'enroll' | 'verify', { title: string; detail: string }>> = {
  enroll: {
    title: 'ตั้งค่ายืนยันตัวตนสองชั้นก่อนใช้งานคอนโซล',
    detail: 'บัญชีผู้ดูแลระบบต้องเปิดใช้ยืนยันตัวตนสองชั้น (2FA) ก่อนเข้าถึงเครื่องมือผู้ดูแล',
  },
  verify: {
    title: 'ยืนยันตัวตนสองชั้นเพื่อเข้าใช้งานคอนโซล',
    detail: 'กรุณากรอกรหัส 6 หลักจากแอปยืนยันตัวตนของคุณเพื่อดำเนินการต่อ',
  },
};
