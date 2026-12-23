'use client';

import { KheawStage, type KheawMood } from '@/src/components/brand/KheawStage';
import { mascotMotion, portfolioGoalMascotAsset } from '@/src/components/portfolio/PortfolioGoalMascot';
import {
  portfolioAssetCount,
  portfolioSummaryMascotState,
  type PortfolioMascotState,
} from '@/src/lib/portfolio/goal-card';
import { signedPercent } from '@/src/lib/portfolio/presentation';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';
import { percentTone } from './overview-ui';

/**
 * KHEAW BESIDE THE PORTFOLIO — one small mascot and one sentence.
 *
 * The artwork comes from `portfolioGoalMascotAsset`, the one table that maps a
 * mood to a picture, so redrawing Kheaw later is a change to that table (or to
 * the `art` prop here) and nothing else on the page.
 *
 * The sentence is built from the reader's own holdings, never from a canned
 * mood line: "วันนี้ ASTS ลงแรงสุด -8.30%" is a fact the summary already holds.
 */

/** Below this, the biggest mover is not worth naming. */
const QUIET_DAY_PERCENT = 0.5;

/** The neutral sticker: the same for every portfolio, so it reveals nothing. */
const MASKED_ASSET = '/brand/03_neutral.png';

/** The shared rule — see `portfolioSummaryMascotState`. */
export function portfolioKheawState(summary: PortfolioSummary): PortfolioMascotState {
  return portfolioSummaryMascotState(summary);
}

/**
 * What Kheaw says, as data: the words, and the move they are about.
 *
 * The percentage travels as a NUMBER beside the words rather than inside them,
 * so the card colours it from the value itself — not by fishing "-2.00%" back
 * out of a sentence, which a wording change would silently break.
 */
export interface PortfolioKheawMessage {
  text: string;
  percent: number | null;
}

export function portfolioKheawMessage(summary: PortfolioSummary): PortfolioKheawMessage | null {
  if (portfolioAssetCount(summary) === 0) {
    return portfolioKheawState(summary).emptyPortfolio
      ? { text: 'เพิ่มหุ้นตัวแรกในพอร์ต แล้ว Kheaw จะคอยดูให้', percent: null }
      : { text: 'ขายหมดแล้ว เงินสดรอลงทุนรอบถัดไป', percent: null };
  }
  const moved = summary.holdings.filter(
    (holding): holding is typeof holding & { todayChangePercent: number } =>
      holding.todayChangePercent !== null && Number.isFinite(holding.todayChangePercent),
  );
  if (moved.length === 0) return null;
  const biggest = moved.reduce((best, holding) =>
    Math.abs(holding.todayChangePercent) > Math.abs(best.todayChangePercent) ? holding : best);
  if (Math.abs(biggest.todayChangePercent) < QUIET_DAY_PERCENT) return { text: 'วันนี้หุ้นในพอร์ตแทบไม่ขยับ', percent: null };
  const verb = biggest.todayChangePercent > 0 ? 'ขึ้นแรงสุด' : 'ลงแรงสุด';
  return { text: `วันนี้ ${biggest.symbol} ${verb}`, percent: biggest.todayChangePercent };
}

/** The same message as one plain sentence (screen readers, tests, copy). */
export function portfolioKheawLine(summary: PortfolioSummary): string | null {
  const message = portfolioKheawMessage(summary);
  if (!message) return null;
  return message.percent === null ? message.text : `${message.text} ${signedPercent(message.percent)}`;
}

export function PortfolioKheaw({
  summary,
  visible,
  size = 88,
}: {
  summary: PortfolioSummary | null;
  /** False while balances are hidden: Kheaw's face would give the day away. */
  visible: boolean;
  size?: number;
}) {
  const state = summary && visible ? portfolioKheawState(summary) : null;
  const message = summary && visible ? portfolioKheawMessage(summary) : null;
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
          {message.text}
          {/*
            The move on a line of its own: on a phone the sentence and the
            number used to break wherever the width ran out, leaving "-1.73%"
            stranded. Now it always sits under the words, as the figure.
          */}
          {message.percent !== null && <span
            className={`block font-semibold tabular-nums ${percentTone(message.percent)}`}
            data-testid="portfolio-kheaw-move"
          >
            {signedPercent(message.percent)}
          </span>}
        </p>
      )}
    </div>
  );
}
