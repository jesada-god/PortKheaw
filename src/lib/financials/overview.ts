import {
  NO_DATA, amountParts, compareAmount, comparePoints, formatPerShare, netMargin, periodName, yearEarlier,
  type Direction, type PriceToEarnings,
} from './presentation';
import type { StatementPeriod } from './types';

/** The figures and one-line answers on the งบการเงิน tab. No drawing, no guesses. */

export type Metric = 'revenue' | 'netIncome' | 'margin';

export const METRICS: Array<{ id: Metric; label: string }> = [
  { id: 'revenue', label: 'รายได้' },
  { id: 'netIncome', label: 'กำไรสุทธิ' },
  { id: 'margin', label: 'อัตรากำไร' },
];

const known = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && Number.isFinite(value);

export function metricValue(period: StatementPeriod, metric: Metric): number | null {
  const value = metric === 'margin' ? netMargin(period) : period.values[metric];
  return known(value) ? value : null;
}

const percentText = (value: number) =>
  value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export interface Reading {
  title: string;
  /** `null` when the company did not report it. */
  number: string | null;
  unit: string;
  /** `direction` is `null` where no change can be stated. */
  change: { text: string; note: string; direction: Direction | null } | null;
  eps: string | null;
}

function changeFrom(now: number, before: number | null, metric: Metric): Reading['change'] {
  if (before === null) return { text: '', note: 'ไม่มีข้อมูลปีก่อนให้เทียบ', direction: null };
  if (metric === 'margin') {
    const points = comparePoints(now, before)!;
    return { ...points, note: 'จากปีก่อน' };
  }
  if (before <= 0) {
    return { text: '', note: `ปีก่อน${before < 0 ? 'ติดลบ' : 'เป็น 0'} จึงเทียบเป็นเปอร์เซ็นต์ไม่ได้`, direction: null };
  }
  const change = compareAmount(now, before)!;
  // A profit that became a loss is said in words, which already name both sides.
  return { ...change, note: now < 0 ? '' : 'จากปีก่อน' };
}

/** Everything written above the bars for one period. */
export function readMetric(
  period: StatementPeriod,
  /** The whole history, so the oldest bar can still find its year earlier. */
  history: readonly StatementPeriod[],
  metric: Metric,
  currency: string,
): Reading {
  const value = metricValue(period, metric);
  const before = yearEarlier(period, history);
  const title = `${periodName(period)}${period.periodEnd === history.at(-1)?.periodEnd ? ' (ล่าสุด)' : ''}`;
  const eps = metric === 'netIncome' && known(period.values.dilutedEps)
    ? `EPS ปรับลด ${formatPerShare(period.values.dilutedEps, currency)}` : null;
  if (value === null) return { title, number: null, unit: '', change: null, eps };
  const change = changeFrom(value, before && metricValue(before, metric), metric);
  if (metric === 'margin') return { title, number: percentText(value), unit: '%', change, eps };
  const { number, unit } = amountParts(value);
  return { title, number: `${value < 0 ? '-' : ''}${number}`, unit: `${unit} ${currency}`.trim(), change, eps };
}

export interface BarShape { top: number; height: number }

/** Bars on one scale that always holds zero; a loss hangs below it. */
export function barShapes(values: ReadonlyArray<number | null>, height: number, least = 2): Array<BarShape | null> {
  const present = values.filter(known);
  const highest = Math.max(0, ...present);
  const lowest = Math.min(0, ...present);
  const scale = highest === lowest ? 0 : height / (highest - lowest);
  const zero = scale === 0 ? height : highest * scale;
  return values.map((value) => {
    if (!known(value)) return null;
    const size = Math.max(least, Math.abs(value) * scale);
    return { top: value < 0 ? Math.min(zero, height - size) : Math.max(0, zero - size), height: size };
  });
}

/** FY is written on the first bar and wherever a fiscal year begins. */
export const barLabel = (period: StatementPeriod, index: number) => {
  const year = `FY${String(period.fiscalYear).slice(-2)}`;
  return period.fiscalQuarter === null
    ? { name: year, year: '' }
    : { name: `Q${period.fiscalQuarter}`, year: index === 0 || period.fiscalQuarter === 1 ? year : '' };
};

const follows = (before: StatementPeriod, after: StatementPeriod) =>
  before.fiscalQuarter === null || after.fiscalQuarter === null
    ? before.fiscalQuarter === after.fiscalQuarter && after.fiscalYear - before.fiscalYear === 1
    : after.fiscalYear * 4 + after.fiscalQuarter - (before.fiscalYear * 4 + before.fiscalQuarter) === 1;

/** A smaller move than this, in points, is no move, and ends a run. */
const STEADY_POINTS = 0.5;

const COUNT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า', 'สิบ', 'สิบเอ็ด'];

function marginMove(before: StatementPeriod | undefined, after: StatementPeriod | undefined): Direction | null {
  if (!before || !after || !follows(before, after)) return null;
  const [from, to] = [netMargin(before), netMargin(after)];
  if (from === null || to === null) return null;
  // Rounded past float noise only, so exactly half a point still counts.
  const change = Number((to - from).toFixed(6));
  return Math.abs(change) < STEADY_POINTS ? 'flat' : change > 0 ? 'up' : 'down';
}

export function marginStory(history: readonly StatementPeriod[]) {
  const latest = history.at(-1);
  const move = marginMove(history.at(-2), latest);
  const recent = history.slice(-3).map((period) => ({ period, margin: netMargin(period) }));
  const text = (() => {
    if (latest && known(latest.values.netIncome) && latest.values.netIncome < 0) return 'ยังขาดทุน';
    if (!latest || netMargin(latest) === null) return NO_DATA;
    const unit = latest.fiscalQuarter === null ? 'ปี' : 'ไตรมาส';
    if (move === null) return `ไม่มีข้อมูล${unit}ก่อนให้เทียบ`;
    if (move === 'flat') return `ใกล้เคียง${unit}ก่อน`;
    let run = 1;
    while (marginMove(history.at(-2 - run), history.at(-1 - run)) === move) run += 1;
    const word = move === 'up' ? 'เพิ่มขึ้น' : 'ลดลง';
    return run >= 2 ? `${word}${COUNT[run] ?? run}${unit}ติด` : `${word}จาก${unit}ก่อน`;
  })();
  return { text, falling: move === 'down', recent };
}

export function positionStory(period: StatementPeriod) {
  const { cash, shortTermInvestments, debt } = period.values;
  const hasCash = known(cash);
  const hasInvestments = known(shortTermInvestments);
  // Without the cash line, investments alone would understate what is held.
  const funds = hasCash ? cash + (hasInvestments ? shortTermInvestments : 0) : null;
  const owed = known(debt) ? debt : null;
  const text = owed === 0 ? 'ไม่มีหนี้เงินกู้'
    : owed === null ? funds === null ? NO_DATA : 'ไม่มีข้อมูลหนี้เงินกู้'
      : funds === null ? 'ไม่มีข้อมูลเงินสด'
        : funds > owed ? 'เงินสดมากกว่าหนี้เงินกู้'
          : funds < owed ? 'หนี้เงินกู้มากกว่าเงินสด' : 'เงินสดเท่ากับหนี้เงินกู้';
  return { text, funds, debt: owed, cashOnly: hasCash && !hasInvestments };
}

export function earningsPriceText(pe: PriceToEarnings): string {
  if (pe.kind === 'loss') return 'คิด P/E ไม่ได้ เพราะยังขาดทุน';
  return pe.kind === 'ratio' ? `${pe.value.toFixed(1)} เท่า` : NO_DATA;
}
