import { MODEL_VERSION, VALUATION_CONFIG as C, type Category, type MethodId } from './config';
import { weightsFor, type Calibration } from './engine';
import { median } from './models';
import type { MethodResult } from './types';

/** One company on one past day, valued with what was known that day. */
export interface Observation {
  symbol: string;
  date: string;
  category: Category;
  price: number;
  /** Month-end price twelve months later. Used to score, never to value. */
  future: number;
  methods: Pick<MethodResult, 'id' | 'value'>[];
}

export const logError = (future: number, value: number) => Math.abs(Math.log(future / value));

/** Method error by kind of company. Give it the tuning period only. */
export function measureErrors(items: readonly Observation[]): Calibration['errors'] {
  const found = new Map<Category, Map<MethodId, number[]>>();
  for (const item of items) {
    const methods = found.get(item.category) ?? new Map<MethodId, number[]>();
    found.set(item.category, methods);
    for (const { id, value } of item.methods) methods.set(id, [...methods.get(id) ?? [], logError(item.future, value)]);
  }
  return Object.fromEntries([...found].map(([category, methods]) => [category, Object.fromEntries(
    [...methods].map(([id, errors]) => [id, { error: median(errors)!, samples: errors.length }]),
  )]));
}

/** The published number for an observation, or `null` where the app would show none. */
export function blend(item: Observation, calibration: Calibration): number | null {
  if (item.methods.length < C.minMethods) return null;
  const values = item.methods.map((method) => method.value);
  if (Math.max(...values) > C.maxSpread * Math.min(...values)) return null;
  const { used } = weightsFor(item.category, item.methods.map((method) => method.id), calibration);
  return item.methods.reduce((sum, method) => sum + method.value * used.get(method.id)!, 0);
}

function ranks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const result = new Array<number>(values.length);
  for (let start = 0; start < order.length;) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]!.value === order[start]!.value) end += 1;
    for (let index = start; index <= end; index += 1) result[order[index]!.index] = (start + end) / 2;
    start = end + 1;
  }
  return result;
}

export function rankCorrelation(left: readonly number[], right: readonly number[]): number | null {
  if (left.length !== right.length || left.length < 3) return null;
  const a = ranks(left);
  const b = ranks(right);
  const mean = (left.length - 1) / 2;
  let top = 0;
  let sumA = 0;
  let sumB = 0;
  a.forEach((rank, index) => {
    top += (rank - mean) * (b[index]! - mean);
    sumA += (rank - mean) ** 2;
    sumB += (b[index]! - mean) ** 2;
  });
  return sumA > 0 && sumB > 0 ? top / Math.sqrt(sumA * sumB) : null;
}

export interface Score {
  /** Observations with a published number, and all observations. */
  samples: number;
  considered: number;
  error: number | null;
  /** Error of simply expecting today's price in a year: the bar to beat. */
  priceError: number | null;
  /** Mean over days of the rank correlation between value/price and the next twelve months. */
  rankCorrelation: number | null;
  days: number;
  /** Days on which that correlation was above zero. */
  positiveDays: number;
}

export function score(items: readonly Observation[], calibration: Calibration): Score {
  const valued = items.flatMap((item) => { const value = blend(item, calibration); return value === null ? [] : [{ item, value }]; });
  const byDay = new Map<string, typeof valued>();
  for (const entry of valued) byDay.set(entry.item.date, [...byDay.get(entry.item.date) ?? [], entry]);
  const daily = [...byDay.values()].filter((day) => day.length >= 30).flatMap((day) => rankCorrelation(
    day.map(({ item, value }) => value / item.price), day.map(({ item }) => item.future / item.price),
  ) ?? []);
  return {
    samples: valued.length, considered: items.length,
    error: median(valued.map(({ item, value }) => logError(item.future, value))),
    priceError: median(valued.map(({ item }) => logError(item.future, item.price))),
    rankCorrelation: daily.length ? daily.reduce((sum, value) => sum + value, 0) / daily.length : null,
    days: daily.length, positiveDays: daily.filter((value) => value > 0).length,
  };
}

/**
 * Tunes on the early period, then keeps the tuned weights only if they beat the
 * starting ones on days the tuning never saw. A tuning day's outcome is a price
 * twelve months later, so the test starts at least that long after the last one.
 */
export function calibrate(items: readonly Observation[], periods: { tuneTo: string; testFrom: string }) {
  const embargoEnd = `${Number(periods.tuneTo.slice(0, 4)) + 1}${periods.tuneTo.slice(4)}`;
  if (periods.testFrom < embargoEnd) throw new Error('The test period must start twelve months after the tuning period');
  const tune = items.filter((item) => item.date <= periods.tuneTo);
  const test = items.filter((item) => item.date >= periods.testFrom);
  const errors = measureErrors(tune);
  const starting: Calibration = { useTuned: false, errors };
  const tuned: Calibration = { useTuned: true, errors };
  const result = { tune: { starting: score(tune, starting), tuned: score(tune, tuned) }, test: { starting: score(test, starting), tuned: score(test, tuned) } };
  const better = result.test.tuned.error !== null && result.test.starting.error !== null && result.test.tuned.error < result.test.starting.error;
  return { modelVersion: MODEL_VERSION, periods, useTuned: better, errors, testErrors: measureErrors(test), ...result };
}
