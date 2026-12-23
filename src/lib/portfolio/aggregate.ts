import { fixed, fixedPercent, fixedToNumber, type Fixed } from '../money/fixed';
import { combineDayChangeSources } from './day-change';
import type { GoalProgress, PortfolioGoal, PortfolioSummary, RealizedYear } from './types';

export interface PortfolioValuationCoverage {
  pricedAssets: number;
  totalAssets: number;
  verifiedValueUsd: number | null;
}

function sum(values: number[]): number {
  return fixedToNumber(values.reduce<Fixed>((total, value) => total + fixed(value), 0n));
}

/** Year-by-year realized money, added up across portfolios. */
function combineRealizedYears(summaries: readonly PortfolioSummary[]): RealizedYear[] {
  const years = new Map<string, RealizedYear[]>();
  for (const summary of summaries) {
    for (const entry of summary.realizedByYear ?? []) years.set(entry.year, [...(years.get(entry.year) ?? []), entry]);
  }
  const field = (entries: RealizedYear[], key: Exclude<keyof RealizedYear, 'year'>) => sum(entries.map((entry) => entry[key]));
  return [...years.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([year, entries]) => ({
      year,
      trades: field(entries, 'trades'),
      options: field(entries, 'options'),
      dividends: field(entries, 'dividends'),
      fees: field(entries, 'fees'),
      withholdingTax: field(entries, 'withholdingTax'),
      total: field(entries, 'total'),
    }));
}

function sumNullable(values: Array<number | null>): number | null {
  return values.some((value) => value === null)
    ? null
    : sum(values as number[]);
}

/** Combines already isolated portfolio results, never replaying transactions across portfolios. */
export function aggregatePortfolioSummaries(summaries: readonly PortfolioSummary[]): PortfolioSummary {
  const totalValue = sumNullable(summaries.map((summary) => summary.totalValue));
  const totalGain = sumNullable(summaries.map((summary) => summary.totalGain));
  const todayChange = sumNullable(summaries.map((summary) => summary.todayChange));
  const netDepositedCapital = sum(summaries.map((summary) => summary.netDepositedCapital));
  const netTransferredCapital = sum(summaries.map((summary) => summary.netTransferredCapital));
  const returnBasis = sum(summaries.map((summary) =>
    summary.returnBasis ?? Math.max(0, summary.netDepositedCapital + summary.netTransferredCapital)));
  const previousCyclesGain = sum(summaries.map((summary) => summary.previousCyclesGain ?? 0));
  const previousValue = totalValue === null || todayChange === null ? null : fixed(totalValue) - fixed(todayChange);
  return {
    holdings: summaries.flatMap((summary) => summary.holdings),
    optionPositions: summaries.flatMap((summary) => summary.optionPositions),
    cashBalance: sum(summaries.map((summary) => summary.cashBalance)),
    marketValue: sumNullable(summaries.map((summary) => summary.marketValue)),
    equityMarketValue: sumNullable(summaries.map((summary) => summary.equityMarketValue)),
    optionsMarketValue: sumNullable(summaries.map((summary) => summary.optionsMarketValue)),
    costBasis: sum(summaries.map((summary) => summary.costBasis)),
    optionRemainingCost: sum(summaries.map((summary) => summary.optionRemainingCost)),
    realizedGain: sum(summaries.map((summary) => summary.realizedGain)),
    unrealizedGain: sumNullable(summaries.map((summary) => summary.unrealizedGain)),
    totalValue,
    netDepositedCapital,
    netTransferredCapital,
    totalGain,
    /*
     * Each portfolio's gain is already its current cycle's gain, so the combined
     * percentage is the combined gain over the combined capital those cycles
     * held at their peak. A position transferred between two portfolios can be
     * counted in both peaks, which only ever makes this figure more modest.
     */
    totalGainPercent: totalGain === null || returnBasis <= 0
      ? null
      : fixedToNumber(fixedPercent(fixed(totalGain), fixed(returnBasis))),
    returnBasis,
    previousCyclesGain,
    cycleStartedAt: summaries.map((summary) => summary.cycleStartedAt ?? null)
      .filter((value): value is string => value !== null).sort().at(-1) ?? null,
    // Cycles belong to one portfolio's own history; there is no combined list.
    cycles: summaries.length === 1 ? summaries[0].cycles : undefined,
    realizedByYear: combineRealizedYears(summaries),
    todayChange,
    todayChangePercent: todayChange === null || previousValue === null
      ? null
      : fixedToNumber(fixedPercent(fixed(todayChange), previousValue)),
    /*
     * The combined figure is attributed through the same reconciliation one
     * portfolio uses on its own positions, so two portfolios resolved against
     * different sessions — one holding only equities whose closes were captured,
     * one holding a contract that is still quoting live — produce a caption that
     * is true of BOTH halves rather than of whichever came first.
     */
    ...(() => {
      const combined = todayChange === null ? null : combineDayChangeSources(
        summaries.map((summary) => summary.todayChangeSource === null ? null : {
          close: 0,
          prevClose: 0,
          sessionDate: summary.todayChangeAsOf,
          source: summary.todayChangeSource,
          provider: null,
        }),
      );
      return {
        todayChangeAsOf: combined?.sessionDate ?? null,
        todayChangeSource: combined?.source ?? null,
      };
    })(),
    hasMissingPrices: summaries.some((summary) => summary.hasMissingPrices),
  };
}

export function calculateGoalProgress(currentValue: number | null, goal: PortfolioGoal): GoalProgress {
  if (goal.targetValueUsd === null) {
    return { progressPercent: null, remainingAmount: null, status: 'unset', reason: null };
  }
  if (!Number.isFinite(goal.targetValueUsd) || goal.targetValueUsd <= 0) {
    return {
      progressPercent: null,
      remainingAmount: null,
      status: 'unavailable',
      reason: 'เป้าหมายต้องมากกว่า 0',
    };
  }
  if (currentValue === null || !Number.isFinite(currentValue)) {
    return {
      progressPercent: null,
      remainingAmount: null,
      status: 'unavailable',
      reason: 'คำนวณไม่ได้เพราะยังมีสินทรัพย์ที่ไม่มีราคาปัจจุบัน',
    };
  }
  if (currentValue < 0) {
    return {
      progressPercent: 0,
      remainingAmount: goal.targetValueUsd - currentValue,
      status: 'negative',
      reason: 'มูลค่าพอร์ตติดลบ',
    };
  }
  const progressPercent = currentValue / goal.targetValueUsd * 100;
  return {
    progressPercent,
    remainingAmount: Math.max(0, goal.targetValueUsd - currentValue),
    status: progressPercent >= 100 ? 'reached' : 'tracking',
    reason: null,
  };
}

/**
 * Reports only values already calculated from verified quotes. It does not make
 * an incomplete portfolio look complete: callers must label verifiedValueUsd as
 * a covered subtotal whenever pricedAssets < totalAssets.
 */
export function portfolioValuationCoverage(
  summary: PortfolioSummary,
): PortfolioValuationCoverage {
  const openOptions = summary.optionPositions.filter((position) => position.status === 'open');
  const totalAssets = summary.holdings.length + openOptions.length;
  const pricedAssets = summary.holdings.filter((holding) => holding.marketValue !== null).length
    + openOptions.filter((position) => position.marketValue !== null).length;
  const verifiedAssetsValue = [
    ...summary.holdings.map((holding) => holding.marketValue),
    ...openOptions.map((position) => position.marketValue),
  ].reduce<number>((total, value) => total + (value ?? 0), 0);
  const verifiedValueUsd = Number.isFinite(summary.cashBalance + verifiedAssetsValue)
    ? summary.cashBalance + verifiedAssetsValue
    : null;
  return { pricedAssets, totalAssets, verifiedValueUsd };
}
