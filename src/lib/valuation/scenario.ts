import { dcfPerShare } from './models';
import type { ValuationResult } from './types';

type Available = Extract<ValuationResult, { status: 'available' }>;
export interface Dial { start: number; min: number; max: number; step: number }

/** A valuation the reader can turn by hand: two dials, and the value they give. */
export type Scenario =
  | { id: 'cash'; growth: Dial; margin: Dial; flatYears: number; implied: number | null; value: (growth: number, margin: number) => number | null }
  | { id: 'profit'; eps: Dial; multiple: Dial; analysts: number | null; value: (eps: number, multiple: number) => number | null };

const round = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(6));
/** The dial always reaches its own start, however unusual the company is. */
const dial = (start: number, low: number, high: number, step: number): Dial => {
  const at = round(start, step);
  return { start: at, min: Math.min(low, at), max: Math.max(high, at), step };
};
/** The dial shows a rounded start; untouched, it still stands for the card's exact figure. */
const exact = (value: number, at: Dial, start: number) => value === at.start ? start : value;
/** Coarse enough to drag, fine enough to tell apart: about 200 stops over the dial. */
const epsStep = (eps: number) => 10 ** Math.floor(Math.log10(eps * 3 / 100));

export function scenariosOf(result: Available): Scenario[] {
  const found: Scenario[] = [];
  const { revenue, cash, debt, shares, wacc, growthStart, cashMargin, matureMargin, fullGrowthYears, terminalGrowth, impliedGrowth, normalEps } = result.assumptions;
  const dcf = result.methods.some((method) => method.id === 'dcf');
  // Before a young company settles, the margin that matters is the one it arrives at.
  const settled = matureMargin ?? cashMargin;
  if (dcf && revenue && shares && cash !== null && debt !== null && wacc !== undefined && growthStart !== null && cashMargin !== undefined && settled !== undefined && settled > 0 && fullGrowthYears !== undefined) {
    const growthDial = dial(growthStart, -0.1, 0.6, 0.005);
    const marginDial = dial(settled, 0.01, 0.6, 0.005);
    found.push({
      id: 'cash', flatYears: fullGrowthYears, implied: impliedGrowth === undefined ? null : round(impliedGrowth, 0.005),
      growth: growthDial, margin: marginDial,
      value: (growth, margin) => dcfPerShare({
        revenue, shares, cash, debt, wacc, growth: exact(growth, growthDial, growthStart), flatYears: fullGrowthYears, terminal: terminalGrowth,
        ...(matureMargin === null || matureMargin === undefined ? { margin: exact(margin, marginDial, settled) } : { margin: cashMargin, matureMargin: exact(margin, marginDial, settled) }),
      }),
    });
  }
  const analysts = result.nextYearEps !== undefined && result.nextYearEps > 0 ? result.nextYearEps : null;
  const eps = normalEps !== null && normalEps > 0 ? normalEps : analysts;
  const own = result.methods.find((method) => method.id === 'own-pe') ?? result.methods.find((method) => method.id === 'sector-pe');
  if (eps !== null) {
    const step = epsStep(Math.max(eps, analysts ?? 0));
    const multiple = own && normalEps && normalEps > 0 ? own.value / normalEps : result.price / eps;
    const times = Math.min(multiple, 100);
    const epsDial = dial(eps, step, round(Math.max(eps, analysts ?? 0) * 3, step), step);
    const timesDial = dial(times, 3, 60, 0.5);
    found.push({
      id: 'profit', analysts: analysts === null ? null : round(analysts, step),
      eps: epsDial, multiple: timesDial,
      value: (perShare, turned) => perShare > 0 ? exact(perShare, epsDial, eps) * exact(turned, timesDial, times) : null,
    });
  }
  return found;
}
