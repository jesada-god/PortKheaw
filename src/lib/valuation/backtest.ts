import { MODEL_VERSION, type Category, type MethodId } from './config';
import { bandKind, settle, weightsFor, type Calibration } from './engine';
import { median } from './models';
import { RECIPES, type ProfileId } from './recipes';
import type { BandKind, MethodResult, RoughReason } from './types';

/** One company on one past day, valued with what was known that day. */
export interface Observation {
  symbol: string;
  date: string;
  category: Category;
  /** Set when the kind of business had its own recipe. */
  profile?: ProfileId;
  price: number;
  /** Month-end price twelve months later. Used to score, never to value. */
  future: number;
  methods: Pick<MethodResult, 'id' | 'value'>[];
  rough?: readonly RoughReason[];
  /** Yearly swing of the price as known that day. */
  swing?: number | null;
}

/** Whether the figure rests on something other than the usual methods and current accounts. */
const rests = (item: Observation) => item.rough?.some((reason) => reason !== 'wide' && reason !== 'far') ?? false;

export const logError = (future: number, value: number) => Math.abs(Math.log(future / value));

/** A company without a recipe of its own is scored with its industry's formula. */
const keyOf = (item: Observation) => item.profile && RECIPES[item.profile] ? item.profile : item.category;

/** The methods this kind of business is valued by, without the ones that only checked them. */
const mainOf = (item: Observation) => {
  const recipe = item.profile && RECIPES[item.profile];
  return item.methods.filter(({ id }) => !recipe || item.rough?.includes('stand-in') || id in recipe.weights);
};

/** Method error by kind of company, where the usual methods could be used. Give it the tuning period only. */
export function measureErrors(items: readonly Observation[]): Calibration['errors'] {
  const found = new Map<Category | ProfileId, Map<MethodId, number[]>>();
  for (const item of items) {
    if (rests(item)) continue;
    const methods = found.get(keyOf(item)) ?? new Map<MethodId, number[]>();
    found.set(keyOf(item), methods);
    for (const { id, value } of mainOf(item)) methods.set(id, [...methods.get(id) ?? [], logError(item.future, value)]);
  }
  return Object.fromEntries([...found].map(([category, methods]) => [category, Object.fromEntries(
    [...methods].map(([id, errors]) => [id, { error: median(errors)!, samples: errors.length }]),
  )]));
}

/** The published number for an observation, or `null` where the app would show none. */
export function blend(item: Observation, calibration: Calibration): number | null {
  if (item.methods.length === 0) return null;
  const listed = mainOf(item);
  const recipe = item.profile ? RECIPES[item.profile] : undefined;
  const { used } = weightsFor(item.category, listed.map((method) => method.id), calibration, recipe ? { id: item.profile!, recipe } : null);
  return settle({
    main: listed.map(({ id, value }) => ({ id, value, weight: used.get(id)! })),
    others: item.methods.filter((method) => !listed.includes(method)),
    few: item.rough?.includes('few-main') ?? false, price: item.price,
  }).value;
}

const BAND_KINDS: readonly BandKind[] = ['firm', 'wide', 'pooled'];

/** Each observation's miss, measured in units of its share's own swing. */
function misses(items: readonly Observation[], calibration: Calibration) {
  return items.flatMap((item) => {
    const kind = bandKind(item.rough ?? []);
    const value = blend(item, calibration);
    return kind && value !== null && item.swing ? [{ kind, miss: logError(item.future, value) / Math.sqrt(item.swing) }] : [];
  });
}

/** The width that would have held the price a year later half the time. Give it the tuning period only. */
export function measureBand(items: readonly Observation[], calibration: Calibration): NonNullable<Calibration['band']> {
  const found = misses(items, calibration);
  return { width: Object.fromEntries(BAND_KINDS.flatMap((kind) => {
    const middle = median(found.filter((item) => item.kind === kind).map((item) => item.miss));
    return middle === null ? [] : [[kind, middle]];
  })) };
}

/** Share of figures whose band held the price a year later. */
export function bandHeld(items: readonly Observation[], calibration: Calibration) {
  const found = misses(items, calibration);
  const held = (part: typeof found) => part.length ? part.filter(({ kind, miss }) => miss <= (calibration.band?.width[kind] ?? 0)).length / part.length : null;
  return { all: held(found), ...Object.fromEntries(BAND_KINDS.map((kind) => [kind, held(found.filter((item) => item.kind === kind))])), samples: found.length };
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
  // Weights are chosen on figures the usual methods agree on; the rough ones are scored apart.
  const firm = items.filter((item) => !item.rough?.some((reason) => reason !== 'far'));
  const tune = firm.filter((item) => item.date <= periods.tuneTo);
  const test = firm.filter((item) => item.date >= periods.testFrom);
  const errors = measureErrors(items.filter((item) => item.date <= periods.tuneTo));
  const starting: Calibration = { useTuned: false, errors };
  const tuned: Calibration = { useTuned: true, errors };
  const result = { tune: { starting: score(tune, starting), tuned: score(tune, tuned) }, test: { starting: score(test, starting), tuned: score(test, tuned) } };
  const better = result.test.tuned.error !== null && result.test.starting.error !== null && result.test.tuned.error < result.test.starting.error;
  const chosen = better ? tuned : starting;
  const later = items.filter((item) => item.date >= periods.testFrom);
  const rough = {
    wide: score(later.filter((item) => item.rough?.includes('wide') && !rests(item)), chosen),
    other: score(later.filter((item) => rests(item)), chosen),
  };
  const band = measureBand(items.filter((item) => item.date <= periods.tuneTo), chosen);
  return { band, bandHeld: bandHeld(later, { ...chosen, band }), modelVersion: MODEL_VERSION, periods, useTuned: better, errors, testErrors: measureErrors(later), ...result, rough };
}
