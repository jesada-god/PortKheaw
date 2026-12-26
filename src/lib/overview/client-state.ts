import type {
  IndustryGroup,
  MarketBreadth,
  OverviewDashboardData,
  OverviewPrice,
  OverviewSection,
} from './types';

import type { MarketBoard } from '@/src/lib/market-overview/board-types';

export type RetriableOverviewSection =
  Extract<OverviewSection, 'market' | 'industries' | 'watchlist' | 'breadth'>;

export type OverviewSectionValue =
  | MarketBoard
  | IndustryGroup[]
  | OverviewPrice[]
  | MarketBreadth
  | null;

export interface OverviewSectionRelated {
  breadth?: MarketBreadth | null;
  industryData?: OverviewDashboardData['industryData'];
  watchlistPreview?: OverviewDashboardData['watchlistPreview'];
}

export function applyOverviewSectionUpdate(
  current: OverviewDashboardData,
  section: RetriableOverviewSection,
  value: OverviewSectionValue,
  generatedAt: string,
  related: OverviewSectionRelated | null = null,
): OverviewDashboardData {
  if (section === 'market') {
    return { ...current, generatedAt, marketBoard: value as MarketBoard };
  }
  if (section === 'industries') {
    const breadth = related && 'breadth' in related
      ? related.breadth ?? null
      : current.breadth;
    const industryData = related?.industryData ?? {
      ...current.industryData,
      state: 'ready' as const,
      quotesUpdatedAt: generatedAt,
    };
    return {
      ...current,
      generatedAt,
      industries: value as IndustryGroup[],
      breadth,
      industryData,
      newsContext: {
        ...current.newsContext,
        industryNames: (value as IndustryGroup[])
          .slice()
          .sort((left, right) => right.returnPercent - left.returnPercent)
          .slice(0, 8)
          .map((industry) => industry.name),
      },
    };
  }
  if (section === 'watchlist') {
    // The list may have been changed elsewhere since the page loaded: rows and switcher move together.
    return {
      ...current,
      generatedAt,
      watchlist: value as OverviewPrice[],
      watchlistPreview: related?.watchlistPreview ?? current.watchlistPreview,
    };
  }
  return { ...current, generatedAt, breadth: value as MarketBreadth | null };
}
