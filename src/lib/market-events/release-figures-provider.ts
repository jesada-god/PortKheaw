import 'server-only';

import { z } from 'zod';
import { DATE_SLACK_DAYS, RELEASE_SERIES, utcDayOf, type ReleaseRow } from './release-figures';
import { addDays } from './time';

/**
 * US releases from biquote around one UTC day, reduced to the series this page
 * prints. The days either side are for releases biquote files under the wrong one.
 *
 * A SHORT RANGE, on purpose: the endpoint silently stops at 200 rows, and a
 * three-month range came back three weeks long with nothing to say so. Three
 * days are at most about 80 rows. `to` is exclusive.
 */
const ENDPOINT = 'https://biquote.io/api/calendar';
const TIMEOUT_MS = 4_000;
const ROW_CAP = 200;

const TRACKED = new Set(Object.values(RELEASE_SERIES).map((series) => series.eventId));

const value = z.number().finite().nullable();
const instant = z.string().refine((time) => !Number.isNaN(Date.parse(time)));
const rowSchema = z.object({
  eventId: z.string(),
  time: instant,
  period: instant.nullable(),
  unit: z.string(),
  multiplier: z.enum(['none', 'thousands', 'millions', 'billions']),
  digits: z.number().int().min(0).max(6),
  actual: value,
  forecast: value,
  previous: value,
  revisedPrevious: value,
});
const payloadSchema = z.array(z.looseObject({ eventId: z.string() }));

/**
 * Throws on anything that is not a usable answer, so a caller can keep what it
 * already had. An EMPTY answer counts as unusable: this is only asked about days
 * with a scheduled release, so empty means the feed's window has moved past it.
 */
export async function fetchReleaseRows(
  utcDay: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ReleaseRow[]> {
  const url = `${ENDPOINT}?from=${addDays(utcDay, -DATE_SLACK_DAYS)}&to=${addDays(utcDay, DATE_SLACK_DAYS + 1)}&countries=US`;
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`biquote calendar answered ${response.status}`);

  const payload = payloadSchema.parse(await response.json());
  if (payload.length === 0) throw new Error(`biquote calendar has nothing for ${utcDay}`);
  if (payload.length >= ROW_CAP) throw new Error(`biquote calendar was cut short for ${utcDay}`);

  return payload
    .filter((row) => TRACKED.has(row.eventId))
    .map((raw) => {
      const { time, period, ...row } = rowSchema.parse(raw);
      return { ...row, utcDay: utcDayOf(time), period: period === null ? null : utcDayOf(period) };
    });
}
