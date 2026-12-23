'use client';

import { portfolioSummaryMascotState, type PortfolioMascotState } from '@/src/lib/portfolio/goal-card';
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

/** The shared rule, so the Home card and the tracker hero never disagree. */
export const portfolioMoodState = portfolioSummaryMascotState;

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
