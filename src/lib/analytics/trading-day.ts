/**
 * Which calendar day a bar belongs to.
 *
 * US bars are stamped at New York's open or midnight, so their day is read on
 * New York's clock whatever clock the reader has. A 24/7 market's daily bar is
 * stamped at exactly 00:00 UTC; New York would call that the evening before.
 * An intraday bar at that moment really is the evening before, so it says so.
 */

const DAY_SECONDS = 86_400;

export function barTimeZone(epochSeconds: number, intraday = false): 'UTC' | 'America/New_York' {
  return !intraday && epochSeconds % DAY_SECONDS === 0 ? 'UTC' : 'America/New_York';
}

const KEY_FORMATS = {
  UTC: new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }),
  'America/New_York': new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }),
};

/**
 * `YYYY-MM-DD` of the day a bar belongs to.
 *
 * Put together from the parts, never from the formatted text: some browsers
 * write en-CA as MM/DD/YYYY, and a key in that order matches no other day.
 */
export function barDayKey(epochSeconds: number, intraday = false): string {
  const parts = Object.fromEntries(
    KEY_FORMATS[barTimeZone(epochSeconds, intraday)].formatToParts(new Date(epochSeconds * 1_000)).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** "16 ธ.ค. 2569". */
export function thaiBarDay(epochSeconds: number, intraday = false): string {
  return new Date(epochSeconds * 1_000).toLocaleDateString('th-TH', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: barTimeZone(epochSeconds, intraday),
  });
}

const WALL_CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
/** New York only changes its clock on the hour, so one offset serves an hour. */
const offsets = new Map<number, number>();

/** What New York's clock reads, written as if it were UTC, in epoch seconds. */
export function newYorkWallClock(epochSeconds: number): number {
  const hour = Math.floor(epochSeconds / 3_600);
  let offset = offsets.get(hour);
  if (offset == null) {
    const parts = Object.fromEntries(WALL_CLOCK.formatToParts(new Date(hour * 3_600_000)).map((part) => [part.type, Number(part.value)]));
    offset = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) / 1_000 - hour * 3_600;
    offsets.set(hour, offset);
  }
  return epochSeconds + offset;
}

/** "16 ธ.ค. 2569 09:30" on New York's clock, for a bar shorter than a day. */
export function thaiBarTime(epochSeconds: number): string {
  const clock = new Date(newYorkWallClock(epochSeconds) * 1_000).toISOString().slice(11, 16);
  return `${thaiBarDay(epochSeconds, true)} ${clock}`;
}
