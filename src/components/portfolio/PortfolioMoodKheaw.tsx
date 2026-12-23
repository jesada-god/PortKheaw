'use client';

import {
  portfolioAssetCount,
  portfolioEmptyMascotState,
  portfolioTodayState,
  resolvePortfolioMascotState,
  type PortfolioMascotState,
} from '@/src/lib/portfolio/goal-card';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';
import { PortfolioGoalMascot } from './PortfolioGoalMascot';

/** Kheaw with a straight face and nothing to say: what a masked portfolio shows. */
const MASKED_STATE: PortfolioMascotState = {
  mood: 'neutral',
  source: 'none',
  specialEvent: null,
  percent: null,
  message: '',
};

/**
 * The same mood the goal card computes, read off any summary — so the Overview
 * card, the tracker hero and the goal card can never show three different
 * Kheaws for one portfolio.
 */
export function portfolioMoodState(summary: PortfolioSummary): PortfolioMascotState {
  if (portfolioAssetCount(summary) === 0) {
    // Sold out but with a result to show (a cycle that ended in profit or loss
    // and still holds the cash) keeps its mood; truly empty gets the laptop.
    if (summary.totalGain === null || summary.totalGain === 0 || summary.cashBalance <= 0) {
      return portfolioEmptyMascotState();
    }
  }
  return resolvePortfolioMascotState({
    todayReturnPct: summary.todayChangePercent,
    totalReturnPct: summary.totalGainPercent,
    todayDataComplete: portfolioTodayState(summary).kind === 'ready',
  });
}

/**
 * น้องเขียวตามอารมณ์พอร์ต, sized to sit beside a headline figure.
 *
 * While balances are hidden Kheaw stays, but neutral and silent: a beaming or
 * crying mascot next to "••••" would announce exactly what the mask hides.
 */
export function PortfolioMoodKheaw({
  summary,
  visible,
  className = '',
  testId = 'portfolio-mood-kheaw',
}: {
  summary: PortfolioSummary;
  visible: boolean;
  className?: string;
  testId?: string;
}) {
  const state = visible ? portfolioMoodState(summary) : MASKED_STATE;
  return <figure
    className={`flex shrink-0 flex-col items-center gap-1 ${className}`}
    data-testid={testId}
    data-mood={visible ? state.specialEvent ?? state.mood : 'masked'}
  >
    <PortfolioGoalMascot compact state={state} />
    {visible && state.message && <figcaption
      className="max-w-[6.5rem] rounded-[var(--radius-control)] bg-[var(--surface-hover)] px-2 py-1 text-center text-[11px] font-semibold leading-4 text-[var(--text-secondary)] sm:max-w-[9.5rem]"
    >{state.message}</figcaption>}
  </figure>;
}
