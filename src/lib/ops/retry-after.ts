/*
 * How long a supplier asked us to wait, read from its own refusal. Undefined when
 * it did not say: a time nobody gave is never made up.
 */

const DAY_MS = 86_400_000;
const numberOf = (value: string | null | undefined) => {
  const parsed = value === null || value === undefined || value.trim() === '' ? Number.NaN : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

/** Seconds to wait, as the answer itself says: `Retry-After`, else the time the allowance refills. */
export function retryAfterOf(response: Pick<Response, 'status' | 'headers'>, now = Date.now()): number | undefined {
  const { headers } = response;
  const header = headers.get('retry-after');
  const date = header ? Date.parse(header) : Number.NaN;
  // Every answer may carry the refill time. Only a refusal for the allowance makes it a wait.
  const reset = response.status === 429 ? numberOf(headers.get('x-ratelimit-reset')) : null;
  const seconds = numberOf(header) ?? (Number.isFinite(date) ? (date - now) / 1_000 : reset === null ? null : reset - now / 1_000);
  return seconds !== null && seconds > 0 && seconds * 1_000 <= 2 * DAY_MS ? Math.ceil(seconds) : undefined;
}

/** Midnight in California, which is when the model's own daily allowance starts again. */
function nextPacificMidnight(now: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(now)).map((part) => [part.type, Number(part.value)]));
  return now + DAY_MS - (parts.hour! * 3_600 + parts.minute! * 60 + parts.second!) * 1_000;
}

/** The model says in the body of a refusal which allowance ran out and how long to wait. */
export function modelRetryAfter(cause: unknown, now = Date.now()): number | undefined {
  const known = (cause as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds;
  if (typeof known === 'number' && known > 0) return known;
  const text = cause instanceof Error ? cause.message : '';
  if (/per ?day/i.test(text) && (cause as { status?: unknown }).status === 429) return Math.ceil((nextPacificMidnight(now) - now) / 1_000);
  const seconds = Number(/"retryDelay"\s*:\s*"(\d{1,6}(?:\.\d+)?)s"/.exec(text)?.[1]);
  return seconds > 0 ? Math.ceil(seconds) : undefined;
}
