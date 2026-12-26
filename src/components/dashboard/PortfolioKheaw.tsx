'use client';

import { KheawStage, type KheawMood } from '@/src/components/brand/KheawStage';
import { mascotMotion, portfolioGoalMascotAsset } from '@/src/components/portfolio/PortfolioGoalMascot';
import {
  portfolioAssetCount,
  portfolioSummaryMascotState,
  type PortfolioMascotState,
} from '@/src/lib/portfolio/goal-card';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';

/**
 * KHEAW BESIDE THE PORTFOLIO — one small mascot and one sentence.
 *
 * The artwork comes from `portfolioGoalMascotAsset`, the one table that maps a
 * mood to a picture, so redrawing Kheaw later is a change to that table (or to
 * the `art` prop here) and nothing else on the page.
 *
 * Face and sentence both come from the shared rule, so Home and the portfolio
 * page say the same thing: how the whole portfolio is doing since the money went
 * in, not which share moved most today.
 */

/** The neutral sticker: the same for every portfolio, so it reveals nothing. */
const MASKED_ASSET = '/brand/03_neutral.png';

/** The shared rule — see `portfolioSummaryMascotState`. */
export function portfolioKheawState(summary: PortfolioSummary): PortfolioMascotState {
  return portfolioSummaryMascotState(summary);
}

export function portfolioKheawLine(summary: PortfolioSummary): string {
  const state = portfolioKheawState(summary);
  if (portfolioAssetCount(summary) > 0) return state.message;
  return state.emptyPortfolio
    ? 'เพิ่มหุ้นตัวแรกในพอร์ต แล้ว Kheaw จะคอยดูให้'
    : 'ขายหมดแล้ว เงินสดรอลงทุนรอบถัดไป';
}

export function PortfolioKheaw({
  summary,
  visible,
  size = 88,
}: {
  summary: PortfolioSummary | null;
  /** False while balances are hidden: Kheaw's face would give the result away. */
  visible: boolean;
  size?: number;
}) {
  const state = summary && visible ? portfolioKheawState(summary) : null;
  const message = summary && visible ? portfolioKheawLine(summary) : null;
  const mood: KheawMood = state ? mascotMotion(state) : 'calm';
  return (
    <div className="flex w-[6.5rem] shrink-0 flex-col items-center gap-1 text-center sm:w-[8.5rem]" data-testid="portfolio-kheaw">
      <KheawStage
        pose="mark"
        /*
         * Hidden balances wear the plain neutral sticker, not the brand mark:
         * the mark is framed larger than the mood stickers, so Kheaw used to
         * jump in size every time the eye button was pressed.
         */
        src={state ? portfolioGoalMascotAsset(state) : MASKED_ASSET}
        mood={mood}
        size={size}
        className="shrink-0"
      />
      {message && (
        <p
          className="min-w-0 text-xs leading-5 text-[var(--text-secondary)] sm:text-sm sm:leading-6"
          data-testid="portfolio-kheaw-line"
          data-mood-variant={state ? (state.emptyPortfolio ? 'emptyPortfolio' : state.specialEvent ?? state.mood) : undefined}
        >
          {message}
        </p>
      )}
    </div>
  );
}
