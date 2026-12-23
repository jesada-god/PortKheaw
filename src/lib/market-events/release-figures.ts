import type { MarketEvent, MarketEventKind } from './types';

/**
 * ตัวเลขจริง | คาดการณ์ | ครั้งก่อน — what one release says, ready to print.
 *
 * Pure: no fetch, no cache, no clock of its own. `release-figures-provider.ts`
 * talks to biquote and `release-figures-service.ts` decides when.
 *
 * NULL IS NOT ZERO. The feed sends null for "no value" and 0 for a real zero
 * (a flat PPI is news), so nothing here may test a value for truthiness.
 */

/** One headline series per kind. The ids were read off the live feed on 2026-12-24. */
export const RELEASE_SERIES: Partial<Record<MarketEventKind, { eventId: string; label: string }>> = {
  PCE: { eventId: 'a:840010002', label: 'Core PCE YoY' },
  GDP: { eventId: 'a:840010007', label: 'GDP QoQ annualized' },
  CPI: { eventId: 'a:840030007', label: 'CPI YoY' },
  PPI: { eventId: 'a:840030001', label: 'PPI MoM' },
  NFP: { eventId: 'a:840030016', label: 'Nonfarm Payrolls' },
  JOBLESS_CLAIMS: { eventId: 'a:840140001', label: 'Initial Jobless Claims' },
  FOMC: { eventId: 'a:840050014', label: 'อัตราดอกเบี้ย Fed' },
};

/** The only fields kept from a biquote row. */
export interface ReleaseRow {
  eventId: string;
  /** UTC day of the release, `YYYY-MM-DD`. */
  utcDay: string;
  unit: string;
  multiplier: string;
  digits: number;
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  revisedPrevious: number | null;
}

export interface ReleaseFigureView {
  metricLabel: string;
  actualLabel: string;
  /** True while the slot reads "รอประกาศ" rather than a number. */
  actualPending: boolean;
  forecastLabel: string;
  previousLabel: string;
  previousRevised: boolean;
  comparisonTh: 'สูงกว่าคาด' | 'ต่ำกว่าคาด' | 'ตามคาด' | null;
  /** False when biquote had no row for this release and every slot is a placeholder. */
  hasSource: boolean;
}

export const NO_VALUE = '—';
export const PENDING_TH = 'รอประกาศ';

export function utcDayOf(at: string): string {
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * Series id AND day. PCE and GDP publish at the same instant, so time alone
 * cannot tell them apart, and the id alone matches every month of a series.
 */
export function findReleaseRow(event: MarketEvent, rows: readonly ReleaseRow[]): ReleaseRow | null {
  const series = RELEASE_SERIES[event.kind];
  if (!series) return null;
  const day = utcDayOf(event.at);
  return rows.find((row) => row.eventId === series.eventId && row.utcDay === day) ?? null;
}

export function toReleaseFigure(
  event: MarketEvent,
  row: ReleaseRow | null,
  now: string | Date,
): ReleaseFigureView | null {
  const series = RELEASE_SERIES[event.kind];
  if (!series) return null;

  const print = (value: number | null) =>
    (value === null || !row ? NO_VALUE : formatReleaseValue(value, row));
  const actual = row?.actual ?? null;
  const forecast = row?.forecast ?? null;
  const revised = row?.revisedPrevious ?? null;
  const pending = actual === null && new Date(now).valueOf() < new Date(event.at).valueOf();

  return {
    metricLabel: series.label,
    actualLabel: pending ? PENDING_TH : print(actual),
    actualPending: pending,
    forecastLabel: print(forecast),
    previousLabel: print(revised ?? row?.previous ?? null),
    previousRevised: revised !== null,
    comparisonTh: actual === null || forecast === null
      ? null
      : print(actual) === print(forecast)
        ? 'ตามคาด'
        : actual > forecast ? 'สูงกว่าคาด' : 'ต่ำกว่าคาด',
    hasSource: row !== null,
  };
}

const MULTIPLIER_SUFFIX: Record<string, string> = { thousands: 'K', millions: 'M', billions: 'B' };

/**
 * At or above this, a "thousands" value is a full headcount rather than a count
 * of thousands.
 *
 * The live feed sends payrolls as 165 + "thousands" (165K), while its guide
 * shows 152000 + "thousands" for 152K. The two cannot be confused: read as
 * thousands, 100,000 would be a hundred million jobs or claims in one release.
 */
const FULL_COUNT_FLOOR = 100_000;

export function formatReleaseValue(
  value: number,
  { unit, multiplier, digits }: Pick<ReleaseRow, 'unit' | 'multiplier' | 'digits'>,
): string {
  const scaled = multiplier === 'thousands' && Math.abs(value) >= FULL_COUNT_FLOOR
    ? value / 1_000
    : value;
  const magnitude = Math.abs(scaled).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    // Never round away precision the feed did send.
    maximumFractionDigits: Math.max(digits, 3),
  });
  const sign = scaled < 0 ? '−' : '';
  return `${sign}${magnitude}${MULTIPLIER_SUFFIX[multiplier] ?? ''}${unit === 'percent' ? '%' : ''}`;
}
