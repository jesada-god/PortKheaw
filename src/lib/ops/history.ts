import type { OpsServiceId } from './types';

/*
 * Seven days of counts in 28 quarters of a day. Pure, and safe for the browser.
 */

export const WEEK_SLOTS = 28;
const SLOT_MS = 6 * 3_600_000;
const BANGKOK_MS = 7 * 3_600_000;

export interface OpsWeekRow {
  slot: number; service: OpsServiceId;
  passed: number; failed: number; empty: number; msTotal: number; msCount: number;
}
export interface OpsWeek {
  /** The quarter that is still going. */
  slot: number;
  rows: OpsWeekRow[];
}
export type OpsWeekAnswer = { state: 'ready'; week: OpsWeek } | { state: 'missing' } | { state: 'unavailable' };

/** `none`: nothing was called, which is neither good nor bad. */
export type SlotLevel = 'ok' | 'some' | 'most' | 'none';

export const slotStart = (slot: number) => slot * SLOT_MS - BANGKOK_MS;

export function slotLevel(row: OpsWeekRow | undefined): SlotLevel {
  if (!row || row.passed + row.failed + row.empty === 0) return 'none';
  if (!row.failed) return 'ok';
  // One failed call out of one is not a broken afternoon.
  return row.failed >= 3 && row.failed >= row.passed ? 'most' : 'some';
}

export function weekOf(week: OpsWeek, service: OpsServiceId): Array<OpsWeekRow | undefined> {
  const rows = new Map(week.rows.filter((row) => row.service === service).map((row) => [row.slot, row]));
  return Array.from({ length: WEEK_SLOTS }, (_, index) => rows.get(week.slot - WEEK_SLOTS + 1 + index));
}

/** Never rounded up to a clean 100 while something failed. */
export function passRate(rows: ReadonlyArray<OpsWeekRow | undefined>): string | null {
  let passed = 0; let failed = 0;
  for (const row of rows) { passed += row?.passed ?? 0; failed += row?.failed ?? 0; }
  if (passed + failed === 0) return null;
  if (!failed) return '100%';
  return `${(Math.floor(passed / (passed + failed) * 1_000) / 10).toFixed(1)}%`;
}

/** Where a reader is most likely to look first: the latest trouble, else the latest calls. */
export function firstSlot(week: OpsWeek): number {
  const latest = (rows: readonly OpsWeekRow[]) => rows.reduce<number | null>((best, row) => best === null || row.slot > best ? row.slot : best, null);
  return latest(week.rows.filter((row) => row.failed > 0)) ?? latest(week.rows) ?? week.slot;
}

const DAY = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short' });
export function slotText(slot: number): string {
  const from = ((slot % 4) + 4) % 4 * 6;
  const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;
  return `${DAY.format(new Date(slotStart(slot)))} ${hour(from)}–${hour(from + 6)}`;
}
export const slotDay = (slot: number) => DAY.format(new Date(slotStart(slot)));
