'use client';

import { KheawStage, type KheawMood } from '@/src/components/brand/KheawStage';
import { mascotMotion, portfolioGoalMascotAsset } from '@/src/components/portfolio/PortfolioGoalMascot';
import {
  portfolioAssetCount,
  portfolioEmptyMascotState,
  portfolioTodayState,
  resolvePortfolioMascotState,
  type PortfolioMascotState,
} from '@/src/lib/portfolio/goal-card';
import { signedPercent } from '@/src/lib/portfolio/presentation';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';
import { percentTone } from './overview-ui';

/** The trailing signed percentage of a line, coloured like every other move on the card. */
function LineWithMove({ line }: { line: string }) {
  const match = /^(.*\s)([+-]?\d[\d.,]*%)$/.exec(line);
  if (!match) return <>{line}</>;
  const percent = Number(match[2].replace(/[,%]/g, ''));
  return <>{match[1]}<span className={`font-semibold tabular-nums ${percentTone(percent)}`} data-testid="portfolio-kheaw-move">{match[2]}</span></>;
}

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

/** Same rule as the /portfolio goal card, so the two Kheaws never disagree. */
export function portfolioKheawState(summary: PortfolioSummary): PortfolioMascotState {
  if (portfolioAssetCount(summary) === 0) return portfolioEmptyMascotState();
  return resolvePortfolioMascotState({
    todayReturnPct: summary.todayChangePercent,
    totalReturnPct: summary.totalGainPercent,
    todayDataComplete: portfolioTodayState(summary).kind === 'ready',
  });
}

/**
 * The one sentence, or null when the data does not support one.
 *
 * Only holdings with a real day figure are considered; a holding still waiting
 * for its close is skipped, not counted as flat.
 */
export function portfolioKheawLine(summary: PortfolioSummary): string | null {
  if (portfolioAssetCount(summary) === 0) return 'เพิ่มหุ้นตัวแรกในพอร์ต แล้ว Kheaw จะคอยดูให้';
  const moved = summary.holdings.filter(
    (holding): holding is typeof holding & { todayChangePercent: number } =>
      holding.todayChangePercent !== null && Number.isFinite(holding.todayChangePercent),
  );
  if (moved.length === 0) return null;
  const biggest = moved.reduce((best, holding) =>
    Math.abs(holding.todayChangePercent) > Math.abs(best.todayChangePercent) ? holding : best);
  if (Math.abs(biggest.todayChangePercent) < QUIET_DAY_PERCENT) return 'วันนี้หุ้นในพอร์ตแทบไม่ขยับ';
  const verb = biggest.todayChangePercent > 0 ? 'ขึ้นแรงสุด' : 'ลงแรงสุด';
  return `วันนี้ ${biggest.symbol} ${verb} ${signedPercent(biggest.todayChangePercent)}`;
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
  const line = summary && visible ? portfolioKheawLine(summary) : null;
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
      {line && (
        <p
          className="min-w-0 text-xs leading-5 text-[var(--text-secondary)] sm:text-sm sm:leading-6"
          data-testid="portfolio-kheaw-line"
          data-mood-variant={state ? (state.emptyPortfolio ? 'emptyPortfolio' : state.specialEvent ?? state.mood) : undefined}
        >
          <LineWithMove line={line} />
        </p>
      )}
    </div>
  );
}
