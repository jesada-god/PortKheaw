'use client';

import { KheawStage, type KheawMood } from '@/src/components/brand/KheawStage';
import { mascotMotion, portfolioGoalMascotAsset } from '@/src/components/portfolio/PortfolioGoalMascot';
import { usePortfolioPrivacy } from '@/src/hooks/usePortfolioPrivacy';
import {
  portfolioAssetCount,
  portfolioEmptyMascotState,
  portfolioTodayState,
  resolvePortfolioMascotState,
  type PortfolioMascotState,
} from '@/src/lib/portfolio/goal-card';
import type { PortfolioSummary } from '@/src/lib/portfolio/types';

/**
 * THE DASHBOARD'S OPENING LINE.
 *
 * A greeting, the date, and Kheaw wearing the portfolio's mood. No figure is
 * printed here: every number belongs to a section that sources it. Kheaw's face
 * and line come from the same rule the /portfolio goal card uses.
 *
 * The clock is read in Asia/Bangkok on both the server and the client, so the
 * two renders agree except across an hour boundary; `suppressHydrationWarning`
 * covers exactly that one text node and nothing else.
 */

const TIME_ZONE = 'Asia/Bangkok';

export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'สวัสดีตอนเช้า';
  if (hour >= 12 && hour < 17) return 'สวัสดีตอนบ่าย';
  if (hour >= 17 && hour < 21) return 'สวัสดีตอนเย็น';
  return 'สวัสดี';
}

function bangkokHour(now: Date): number {
  const hour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: TIME_ZONE }).format(now);
  return Number.parseInt(hour, 10);
}

function bangkokDate(now: Date): string {
  return new Intl.DateTimeFormat('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: TIME_ZONE,
  }).format(now);
}

/**
 * KHEAW'S MOOD IS THE PORTFOLIO'S, BY THE SAME RULE AS THE GOAL CARD.
 *
 * Built exactly as `buildPortfolioGoalCardModel` builds `mascot` — empty
 * portfolio, the ±50/100% total events, then today's return, then the total —
 * so the Overview Kheaw and the /portfolio Kheaw can never disagree.
 */
export function greetingMascotState(summary: PortfolioSummary): PortfolioMascotState {
  if (portfolioAssetCount(summary) === 0) return portfolioEmptyMascotState();
  return resolvePortfolioMascotState({
    todayReturnPct: summary.todayChangePercent,
    totalReturnPct: summary.totalGainPercent,
    todayDataComplete: portfolioTodayState(summary).kind === 'ready',
  });
}

export const motionForMascot: (state: PortfolioMascotState) => KheawMood = mascotMotion;

export function DashboardGreeting({
  now = new Date(),
  summary = null,
}: {
  now?: Date;
  summary?: PortfolioSummary | null;
}) {
  /*
   * Privacy mode hides the balances, and Kheaw's face is a balance: a crying
   * Kheaw over a masked total says exactly what the mask is for. Hidden, he is
   * the plain brand mark, calm, with nothing to say.
   */
  const { visible } = usePortfolioPrivacy();
  const mascot = summary && visible ? greetingMascotState(summary) : null;
  return (
    <section
      className="panel-hero hero-glow flex min-w-0 items-center gap-4 px-4 py-4 sm:gap-6 sm:px-6 sm:py-5"
      data-testid="overview-greeting"
      aria-label="คำทักทาย"
    >
      <KheawStage
        pose="mark"
        src={mascot ? portfolioGoalMascotAsset(mascot) : undefined}
        mood={mascot ? motionForMascot(mascot) : 'calm'}
        size={96}
        priority
        className="shrink-0"
      />
      <div className="min-w-0">
        <p className="text-xs font-medium text-[var(--text-muted)]" suppressHydrationWarning>
          {bangkokDate(now)}
        </p>
        <h2 className="mt-0.5 text-xl font-bold leading-8 text-[var(--text)] sm:text-2xl" suppressHydrationWarning>
          {greetingFor(bangkokHour(now))}
        </h2>
        {mascot ? (
          <p
            className="mt-1.5 inline-flex max-w-full rounded-[var(--radius-control)] rounded-tl-none border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold leading-6 text-[var(--text)]"
            data-testid="overview-greeting-mood"
            data-mood-variant={mascot.emptyPortfolio ? 'emptyPortfolio' : mascot.specialEvent ?? mascot.mood}
          >
            {mascot.message}
          </p>
        ) : (
          <p className="mt-1 text-sm leading-6 text-[var(--text-secondary)]">
            Kheaw สรุปตลาด พอร์ต และสิ่งที่เปลี่ยนไปไว้ให้ด้านล่างแล้ว
          </p>
        )}
      </div>
    </section>
  );
}
