import { addDays } from './time';
import type { MarketEvent, MarketEventKind } from './types';

/**
 * ตัวเลขจริง | ตลาดคาด | ครั้งก่อน — what one release says, ready to print.
 *
 * Pure: no fetch, no cache, no clock of its own. `release-figures-provider.ts`
 * talks to biquote, `consensus.ts` reads what was typed in from the news, and
 * `release-figures-service.ts` puts them together.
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

/** The only fields kept from a biquote row. Its forecast is not one of them: it is not consensus. */
export interface ReleaseRow {
  eventId: string;
  /** UTC day biquote files the release under, `YYYY-MM-DD`. Not always the real one. */
  utcDay: string;
  /** First day of the month or quarter covered; for claims, the Saturday the week ended. */
  period: string | null;
  unit: string;
  multiplier: string;
  digits: number;
  actual: number | null;
  previous: number | null;
  revisedPrevious: number | null;
}

/** How a number is written. */
export type ReleaseFormat = Pick<ReleaseRow, 'unit' | 'multiplier' | 'digits'>;

/** One release with biquote and the consensus file already put together. */
export interface ReleaseNumbers extends ReleaseFormat {
  actual: number | null;
  /** Where `actual` came from when it was not biquote. */
  actualSource: string | null;
  /** Market consensus from the news. Never biquote's own forecast. */
  forecast: number | null;
  forecastSource: string | null;
  previous: number | null;
  revisedPrevious: number | null;
  hasBiquote: boolean;
}

export interface ReleaseFigureView {
  metricLabel: string;
  actualLabel: string;
  /** True while the slot reads "รอประกาศ" rather than a number. */
  actualPending: boolean;
  /** Named only when the number was typed in from the news. */
  actualSource: string | null;
  forecastLabel: string;
  forecastSource: string | null;
  previousLabel: string;
  previousRevised: boolean;
  comparisonTh: ComparisonLabel | null;
  /** False when nothing about the result is known, from biquote or from the news. */
  hasSource: boolean;
  hasBiquote: boolean;
}

export type ForecastCase = 'high' | 'near' | 'low';
export type ComparisonLabel =
  | 'สูงกว่าคาด' | 'สูงกว่าคาดเล็กน้อย' | 'ตามคาด' | 'ต่ำกว่าคาดเล็กน้อย' | 'ต่ำกว่าคาด';

/**
 * HOW FAR FROM THE FORECAST STILL COUNTS AS NEAR IT, edges included.
 *
 * The app's own choice, not a market standard. Kinds not listed must match at
 * the precision printed: a tenth of a point on inflation is news.
 *
 * `size` is in displayed units (5 = 5K) and holds only for `multiplier`; a row
 * that arrives in another scale falls back to an exact match.
 */
export const NEAR_BANDS: Partial<Record<MarketEventKind, { size: number; multiplier: string }>> = {
  JOBLESS_CLAIMS: { size: 5, multiplier: 'thousands' },
  NFP: { size: 25, multiplier: 'thousands' },
  GDP: { size: 0.2, multiplier: 'none' },
};

/** 4.5 − 4.3 is 0.2000000000000002, which must still count as 0.2. */
const FLOAT_SLACK = 1e-9;

/**
 * The one verdict on actual against forecast. The label under the number and
 * the explanation below it both read this, so they cannot disagree.
 */
export function compareWithForecast(
  kind: MarketEventKind,
  row: ReleaseNumbers,
): { id: ForecastCase; labelTh: ComparisonLabel } | null {
  if (row.actual === null || row.forecast === null) return null;
  if (formatReleaseValue(row.actual, row) === formatReleaseValue(row.forecast, row)) {
    return { id: 'near', labelTh: 'ตามคาด' };
  }
  const gap = displayValue(row.actual, row) - displayValue(row.forecast, row);
  const band = NEAR_BANDS[kind];
  if (band && band.multiplier === row.multiplier && Math.abs(gap) <= band.size + FLOAT_SLACK) {
    return { id: 'near', labelTh: gap > 0 ? 'สูงกว่าคาดเล็กน้อย' : 'ต่ำกว่าคาดเล็กน้อย' };
  }
  return gap > 0 ? { id: 'high', labelTh: 'สูงกว่าคาด' } : { id: 'low', labelTh: 'ต่ำกว่าคาด' };
}

export const NO_VALUE = '—';
export const PENDING_TH = 'รอประกาศ';

export function utcDayOf(at: string): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** How far biquote's date may sit from the schedule and still be the same release. */
export const DATE_SLACK_DAYS = 1;

/** The Saturday that ended the week a claims report covers. */
export function claimsWeekEnding(utcDay: string): string {
  return addDays(utcDay, -(new Date(utcDay).getUTCDay() + 1));
}

/**
 * Series id AND date. PCE and GDP publish at the same instant, so time alone
 * cannot tell them apart, and the id alone matches every month of a series.
 *
 * The date may be a day out: biquote kept the claims of 2026-12-23 on the 24th,
 * the Thursday they were moved from. No series publishes twice within that
 * slack. Claims are weekly, so theirs must also cover the right week.
 */
export function findReleaseRow(event: MarketEvent, rows: readonly ReleaseRow[]): ReleaseRow | null {
  const series = RELEASE_SERIES[event.kind];
  if (!series) return null;
  const day = utcDayOf(event.at);
  const near = rows.filter((row) => row.eventId === series.eventId
    && Math.abs(Date.parse(row.utcDay) - Date.parse(day)) <= DATE_SLACK_DAYS * 86_400_000);
  if (event.kind === 'JOBLESS_CLAIMS') {
    const week = claimsWeekEnding(day);
    return near.find((row) => (row.period === null ? row.utcDay === day : row.period === week)) ?? null;
  }
  return near.find((row) => row.utcDay === day) ?? near[0] ?? null;
}

export function toReleaseFigure(
  event: MarketEvent,
  row: ReleaseNumbers | null,
  now: string | Date,
): ReleaseFigureView | null {
  const series = RELEASE_SERIES[event.kind];
  if (!series) return null;

  const print = (value: number | null) =>
    (value === null || !row ? NO_VALUE : formatReleaseValue(value, row));
  const actual = row?.actual ?? null;
  const revised = row?.revisedPrevious ?? null;
  const pending = actual === null && new Date(now).valueOf() < new Date(event.at).valueOf();

  return {
    metricLabel: series.label,
    actualLabel: pending ? PENDING_TH : print(actual),
    actualPending: pending,
    actualSource: row?.actualSource ?? null,
    forecastLabel: print(row?.forecast ?? null),
    forecastSource: row?.forecastSource ?? null,
    previousLabel: print(revised ?? row?.previous ?? null),
    previousRevised: revised !== null,
    comparisonTh: row ? compareWithForecast(event.kind, row)?.labelTh ?? null : null,
    hasSource: row !== null && (row.hasBiquote || row.actual !== null),
    hasBiquote: row?.hasBiquote ?? false,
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

/** The number as printed, before its K, M or B. */
export function displayValue(value: number, { multiplier }: Pick<ReleaseFormat, 'multiplier'>): number {
  return multiplier === 'thousands' && Math.abs(value) >= FULL_COUNT_FLOOR ? value / 1_000 : value;
}

/** The size of a gap, unsigned. Two percentages differ by POINTS, not by a percent. */
export function formatReleaseGap(
  actual: number,
  forecast: number,
  format: ReleaseFormat,
): string {
  const gap = Math.abs(displayValue(actual, format) - displayValue(forecast, format));
  // toFixed drops the float dust in 4.5 − 4.3.
  const size = formatReleaseValue(Number(gap.toFixed(6)), { ...format, unit: 'none' });
  return format.unit === 'percent' ? `${size} จุดเปอร์เซ็นต์` : size;
}

export function formatReleaseValue(
  value: number,
  { unit, multiplier, digits }: ReleaseFormat,
): string {
  const scaled = displayValue(value, { multiplier });
  const magnitude = Math.abs(scaled).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    // Never round away precision the feed did send.
    maximumFractionDigits: Math.max(digits, 3),
  });
  const sign = scaled < 0 ? '−' : '';
  return `${sign}${magnitude}${MULTIPLIER_SUFFIX[multiplier] ?? ''}${unit === 'percent' ? '%' : ''}`;
}
