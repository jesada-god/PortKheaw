import { describe, expect, it } from 'vitest';
import { applyOverviewSectionUpdate } from './client-state';
import { testBoard } from '@/src/test/market-board';
import type { OverviewDashboardData } from './types';

const base = {
  generatedAt: 'old',
  serviceStatus: { level: 'ready', label: 'ready', checkedAt: 'old', affected: [] },
  portfolio: {
    authenticated: false,
    portfolioCount: 0,
    totalPortfolioCount: 0,
    portfolioName: null,
    summary: null,
    baseCurrency: 'USD',
    targetValueUsd: null,
    targetDate: null,
    valuedAt: null,
    todayExchangeDate: null,
    session: null,
    coverage: null,
    portfolios: [],
  },
  usdThbRate: null,
  marketBoard: null,
  industries: [],
  watchlist: [],
  breadth: null,
  industryData: {
    state: 'refreshing',
    classificationUpdatedAt: '2026-07-31T00:00:00.000Z',
    quotesUpdatedAt: null,
    candidateCount: 0,
    completedCount: 0,
    deadlineReached: false,
  },
  newsContext: { portfolioSymbols: [], watchlistSymbols: [], industryNames: [] },
  marketEvents: null,
  overviewV2: false,
  limitations: [],
} satisfies OverviewDashboardData;

describe('overview section retry isolation', () => {
  it('moves the list switcher together with the reloaded watchlist rows', () => {
    const lists = [{ id: 'a', name: 'A', createdAt: '', itemCount: 1 }, { id: 'b', name: 'B', createdAt: '', itemCount: 1 }];
    const current = { ...base, watchlistPreview: { lists, selectedId: 'a', hasMore: false } };
    const answer = { lists, selectedId: 'b', hasMore: false };
    expect(applyOverviewSectionUpdate(current, 'watchlist', [], '', { watchlistPreview: answer }).watchlistPreview).toBe(answer);
    expect(applyOverviewSectionUpdate(current, 'watchlist', [], '').watchlistPreview?.selectedId).toBe('a');
  });

  it('updates only the requested section and preserves last-good siblings', () => {
    const marketBoard = testBoard();
    const current = { ...base, marketBoard };
    const next = applyOverviewSectionUpdate(current, 'breadth', {
      advancing: 2,
      declining: 1,
      unchanged: 0,
      validCount: 3,
      universeCount: 3,
      returnedCount: 3,
      failedCount: 0,
      staleCount: 0,
      upDownRatio: 2,
      breadthPercent: 2 / 3 * 100,
      coveragePercent: 100,
      aboveEma20Percent: null,
      updatedAt: 'new',
      evaluatedAt: 'new',
      durationMs: 10,
      tradingDate: '2026-07-31',
      session: 'regular',
      source: 'alpaca-multi-snapshot',
      feed: 'delayed_sip',
      status: 'partial',
      universeDescription: 'test',
    }, 'new');
    expect(next.marketBoard).toBe(marketBoard);
    expect(next.breadth?.validCount).toBe(3);
    expect(next.generatedAt).toBe('new');
  });

  it('hydrates Industry and Breadth together without reloading sibling sections', () => {
    const marketBoard = testBoard();
    const industries = (
      [{ slug: 'semiconductors', name: 'Semiconductors' }]
    ) as OverviewDashboardData['industries'];
    const next = applyOverviewSectionUpdate(
      { ...base, marketBoard },
      'industries',
      industries,
      'new',
      {
        breadth: {
          advancing: 8,
          declining: 3,
          unchanged: 1,
          validCount: 12,
          universeCount: 12,
          returnedCount: 12,
          failedCount: 0,
          staleCount: 0,
          upDownRatio: 8 / 3,
          breadthPercent: 8 / 12 * 100,
          coveragePercent: 100,
          aboveEma20Percent: null,
          updatedAt: 'new',
          evaluatedAt: 'new',
          durationMs: 10,
          tradingDate: '2026-07-31',
          session: 'regular',
          source: 'alpaca-multi-snapshot',
          feed: 'delayed_sip',
          status: 'partial',
          universeDescription: 'test',
        },
        industryData: {
          ...base.industryData,
          state: 'ready',
          quotesUpdatedAt: 'new',
          candidateCount: 285,
          completedCount: 282,
        },
      },
    );
    expect(next.marketBoard).toBe(marketBoard);
    expect(next.industries).toBe(industries);
    expect(next.breadth?.validCount).toBe(12);
    expect(next.industryData).toMatchObject({
      state: 'ready',
      quotesUpdatedAt: 'new',
      completedCount: 282,
    });
  });
});
