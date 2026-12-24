import { claimsWeekEnding, utcDayOf } from './release-figures';
import { thaiShortDayLabel, thaiShortMonthLabel } from './time';
import type { MarketEvent, MarketEventKind } from './types';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * What a release is about, as a key that sorts in time order: "2026-11" for a
 * month, "2026-Q3" for a quarter, the Saturday for claims, the decision day for
 * the Fed. Null when `referencePeriod` is not in the calendar's own wording.
 */
export function periodKeyOf(event: MarketEvent): string | null {
  if (event.kind === 'JOBLESS_CLAIMS') return claimsWeekEnding(utcDayOf(event.at));
  if (event.kind === 'FOMC') return utcDayOf(event.at);
  if (event.kind === 'GDP') {
    const quarter = /^(Q[1-4]) (\d{4}) /.exec(event.referencePeriod);
    return quarter && `${quarter[2]}-${quarter[1]}`;
  }
  const [name, year] = event.referencePeriod.split(' ');
  const month = MONTHS.indexOf(name) + 1;
  return month > 0 && /^\d{4}$/.test(year ?? '') ? `${year}-${String(month).padStart(2, '0')}` : null;
}

/** "พ.ย. 2569", "ไตรมาส 3/2569", "สัปดาห์ถึง 19 ธ.ค. 2569". */
export function periodKeyLabelTh(kind: MarketEventKind, key: string): string {
  if (kind === 'GDP') return `ไตรมาส ${key.slice(6)}/${Number(key.slice(0, 4)) + 543}`;
  if (kind === 'JOBLESS_CLAIMS') return `สัปดาห์ถึง ${thaiShortDayLabel(key)}`;
  if (kind === 'FOMC') return thaiShortDayLabel(key);
  return thaiShortMonthLabel(key);
}
