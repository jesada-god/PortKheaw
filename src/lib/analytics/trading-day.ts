/**
 * Which calendar day a bar belongs to.
 *
 * US bars are stamped at New York's open or midnight, so their day is read on
 * New York's clock whatever clock the reader has. A 24/7 market's daily bar is
 * stamped at exactly 00:00 UTC; New York would call that the evening before.
 */

const DAY_SECONDS = 86_400;

export function barTimeZone(epochSeconds: number): 'UTC' | 'America/New_York' {
  return epochSeconds % DAY_SECONDS === 0 ? 'UTC' : 'America/New_York';
}

const KEY_FORMATS = {
  UTC: new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }),
  'America/New_York': new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }),
};

/** `YYYY-MM-DD` of the day a bar belongs to. */
export function barDayKey(epochSeconds: number): string {
  return KEY_FORMATS[barTimeZone(epochSeconds)].format(new Date(epochSeconds * 1_000));
}

/** "16 ธ.ค. 2569", or without the year when `short`. */
export function thaiBarDay(epochSeconds: number, short = false): string {
  return new Date(epochSeconds * 1_000).toLocaleDateString('th-TH', {
    day: 'numeric', month: 'short', ...(short ? {} : { year: 'numeric' }), timeZone: barTimeZone(epochSeconds),
  });
}
