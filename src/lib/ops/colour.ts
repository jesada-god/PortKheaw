import type { OpsEventRow, OpsFix, OpsIncidentRow, OpsServiceId, OpsServiceState } from './types';

/*
 * Yellow or red. One question decides it: will waiting be enough?
 *
 *   yellow (`slow`)  it clears by itself: an allowance that refills, a supplier
 *                    that is down for a moment, an answer that is late
 *   red    (`down`)  it does not: somebody has to change something, and `fix`
 *                    says where
 *
 * What was seen is a symptom, so "in the code" is the likely place and not a
 * proven one. Something that was meant to clear and has not becomes red too.
 *
 * Pure, and safe for the browser: no supplier is named here.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** An outage that has lasted this long is not "a moment". */
export const OUTAGE_LIMIT_MS = 30 * MINUTE;
/** Slow, incomplete or now-and-then for this long is somebody's work as well. */
export const LINGER_LIMIT_MS = 24 * HOUR;
/** An allowance counted by the day needs its whole day, and a little more. */
export const ALLOWANCE_LIMIT_MS = 26 * HOUR;
/** A single refusal can be a hiccup on the other side; the same one three times is not. */
const REPEATED = 3;

export const ALLOWANCE_CODES: ReadonlySet<string> = new Set([
  'rate-limited', 'http_429', 'NEWS_PROVIDER_RATE_LIMITED', 'quota_full',
]);
const KEY_CODES = new Set([
  'provider-unauthorized', 'forbidden', 'provider-not-configured', 'http_401', 'http_403',
  'NEWS_PROVIDER_INVALID_KEY', 'NEWS_PROVIDER_NOT_CONFIGURED',
]);
const BILLING_CODES = new Set(['dead_letter', 'invalid_signature']);
const DATABASE_CODES = new Set(['db_unreachable', 'store_error']);
const WAITING_CODES = new Set([
  ...ALLOWANCE_CODES, 'quota_near', 'timeout', 'provider-unavailable', 'upstream-unavailable', 'circuit_open', 'request_failed',
  'stale-data', 'no_usable_data', 'incomplete', 'NEWS_PROVIDER_TIMEOUT', 'NEWS_PROVIDER_UPSTREAM_FAILURE',
  'slow', 'late', 'recovering', 'retrying', 'partial', 'prices_missing', 'alerts_waiting', 'push_failed', 'push_refused', 'step_failed',
  'store_timeout', 'news_unreadable', 'figures_unavailable', 'http_408', 'http_502', 'http_503', 'http_504', 'http_529',
]);
/** Early signs. They never become a job for anybody by lasting. */
const NEVER_RED = new Set(['quota_near', 'quota_full', 'recovering']);
/** Services somebody else runs, where a server error is theirs. */
const SUPPLIED: ReadonlySet<OpsServiceId> = new Set(['price', 'chart', 'options', 'news', 'gemini']);
/** Rows of these mix many kinds of work, so one that passes says nothing of one that fails. */
const MIXED: ReadonlySet<OpsServiceId> = new Set(['web', 'cron']);

/** Where a person has to go for this code, or null when waiting is enough. */
export function fixOf(service: OpsServiceId, code: string | null): OpsFix | null {
  if (code === null) return 'code';
  if (KEY_CODES.has(code)) return 'key';
  if (BILLING_CODES.has(code)) return 'billing';
  if (DATABASE_CODES.has(code)) return 'db';
  if (code === 'missed') return 'timer';
  if (WAITING_CODES.has(code) || (SUPPLIED.has(service) && /^http_5\d\d$/.test(code))) return null;
  return 'code';
}

/** Where to look once waiting has not been enough. */
function overdueFix(service: OpsServiceId, code: string | null): OpsFix {
  if (service === 'db' || code === 'store_timeout' || code === 'news_unreadable') return 'db';
  if (service === 'pay') return 'billing';
  return code === 'late' ? 'timer' : 'code';
}

/** The next 00:00 UTC, 07:00 in Bangkok, which is when our own daily allowance starts again. */
export const nextQuotaDay = (now: number) => (Math.floor(now / (24 * HOUR)) + 1) * 24 * HOUR;

/** When it works again, only where somebody told us. Never a guess. */
function returnsAt(code: string | null, rows: readonly OpsEventRow[], now: number): number | null {
  if (code === 'quota_full') return nextQuotaDay(now);
  if (code === null || !ALLOWANCE_CODES.has(code)) return null;
  const told = rows.find((row) => row.status === 'failed' && typeof row.meta.retryAfter === 'number');
  const at = told ? told.at + told.meta.retryAfter! * 1_000 : 0;
  return at > now ? at : null;
}

const passed = (row: OpsEventRow) => row.status === 'ok' || row.status === 'slow';
/** The latest calls went through, or did within the outage limit. */
function passing(rows: readonly OpsEventRow[], now: number): boolean {
  let run = 0;
  for (const row of rows) {
    if (now - row.at > OUTAGE_LIMIT_MS) return false;
    run = passed(row) ? run + 1 : 0;
    if (run >= REPEATED) return true;
  }
  return false;
}

type Symptom = Pick<OpsServiceState, 'id' | 'level' | 'code' | 'lastAt'>;

/**
 * The colour of a fault of the service's own. `symptom.level` says how bad it
 * looks (`slow`: some of it, `down`: all of it) before that question is asked.
 */
export function colourOf(symptom: Symptom, input: {
  rows: readonly OpsEventRow[]; open: OpsIncidentRow | undefined; now: number;
}): Pick<OpsServiceState, 'level' | 'fix' | 'backAt' | 'overdue'> {
  const { id, code } = symptom;
  const { rows, open, now } = input;
  const all = symptom.level === 'down';
  const red = (fix: OpsFix, overdue = false) => ({ level: 'down' as const, fix, backAt: null, overdue });

  const place = fixOf(id, code);
  if (place !== null && (all || (code !== 'empty' && code !== 'missed' && !leadingPasses(rows)
    && rows.filter((row) => row.status === 'failed' && row.code === code).length >= REPEATED))) return red(place);

  const backAt = returnsAt(code, rows, now);
  if (backAt === null && !NEVER_RED.has(code ?? '')) {
    const lasted = open ? now - open.openedAt : 0;
    const allowance = ALLOWANCE_CODES.has(code ?? '');
    if (code === 'late' && symptom.lastAt !== null && now - symptom.lastAt > 2 * HOUR) return red('timer', true);
    if (all && !allowance && lasted >= OUTAGE_LIMIT_MS && (MIXED.has(id) || !passing(rows, now))) return red(overdueFix(id, code), true);
    if (lasted >= (allowance ? ALLOWANCE_LIMIT_MS : LINGER_LIMIT_MS)) return red(overdueFix(id, code), true);
  }
  return { level: 'slow', fix: null, backAt, overdue: false };
}

const leadingPasses = (rows: readonly OpsEventRow[]) => rows.length >= REPEATED && rows.slice(0, REPEATED).every(passed);
