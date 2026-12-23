import { US_EQUITY_TIMEZONE, exchangeSessionDate } from '@/src/lib/market-data/session';
import type { IndustryGroup, MarketBreadth } from '@/src/lib/overview/types';
import type { MarketBoard } from './board-types';

/**
 * WHAT SITS UNDER THE MARKET CARDS, AND ONLY WHEN IT IS ABOUT THE SAME DAY.
 *
 * Each of these returns null rather than an approximation. The page then shows
 * nothing in its place, because a comparison across two different sessions
 * looks exactly like a true one.
 */

export interface PortfolioComparison {
  portfolioPercent: number;
  indexPercent: number;
  date: string;
}

/**
 * The portfolio's day beside the S&P 500's.
 *
 * The day change is price × quantity held, so a deposit is never profit. It can
 * still distort the percentage, through the balance it is divided by, and a
 * share bought today did not move for the owner from yesterday's close. Any
 * ledger entry on or after the session date therefore withholds the comparison.
 */
export function comparePortfolio(input: {
  board: MarketBoard | null;
  summary: {
    todayChangePercent: number | null;
    todayChangeSource: 'live' | 'snapshot' | null;
    todayChangeAsOf: string | null;
    hasMissingPrices: boolean;
    holdings: readonly { symbol: string }[];
    optionPositions: readonly { status: string }[];
  } | null;
  transactionDates: readonly string[];
}): PortfolioComparison | null {
  const { board, summary } = input;
  const index = board?.items.SPX;
  const day = index?.series['1D'];
  if (!board || !index || !day || !summary || summary.todayChangePercent === null || summary.hasMissingPrices) return null;
  const date = summary.todayChangeSource === 'live' ? board.exchangeDate : summary.todayChangeAsOf;
  if (!date || index.priceDate !== date) return null;
  const invested = summary.holdings.length > 0 || summary.optionPositions.some((item) => item.status === 'open');
  // A coin's day ends at a different hour than the index's.
  if (!invested || summary.holdings.some((item) => /-(USD|USDT)$/.test(item.symbol))) return null;
  if (input.transactionDates.some((at) => at.slice(0, 10) >= date)) return null;
  return { portfolioPercent: summary.todayChangePercent, indexPercent: day.changePercent, date };
}

export function comparisonSentence({ portfolioPercent, indexPercent }: PortfolioComparison): string {
  const gap = Number(portfolioPercent.toFixed(2)) - Number(indexPercent.toFixed(2));
  if (Math.abs(gap) < 0.1) return 'พอร์ตขยับใกล้เคียงกับ S&P 500';
  return `พอร์ตทำได้${gap > 0 ? 'ดีกว่า' : 'น้อยกว่า'} S&P 500 อยู่ ${Math.abs(gap).toFixed(2)} จุดเปอร์เซ็นต์`;
}

export function currentBreadth(board: MarketBoard | null, breadth: MarketBreadth | null): MarketBreadth | null {
  return board && breadth?.status === 'ready' && breadth.tradingDate === board.expectedSessionDate ? breadth : null;
}

export interface SectorEnds { best: IndustryGroup; worst: IndustryGroup }

export function sectorEnds(
  board: MarketBoard | null, industries: readonly IndustryGroup[], state: string,
): SectorEnds | null {
  if (!board || state !== 'ready') return null;
  const current = industries.filter((group) => group.updatedAt
    && exchangeSessionDate(group.updatedAt, US_EQUITY_TIMEZONE) === board.expectedSessionDate
    && Number.isFinite(group.returnPercent));
  // With a couple of groups "the strongest" is not a statement about a market.
  if (current.length < 5) return null;
  const sorted = [...current].sort((left, right) => right.returnPercent - left.returnPercent);
  return { best: sorted[0]!, worst: sorted.at(-1)! };
}
