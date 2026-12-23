import { describe, expect, it, vi } from 'vitest';
import type { NewsArticle, NewsProvider } from './types';

vi.mock('server-only', () => ({}));

const captured: { articles: readonly NewsArticle[]; pointRange?: { min: number; max: number } }[] = [];
vi.mock('./summary-feed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./summary-feed')>();
  return {
    ...actual,
    resolveNewsSummaryPayload: vi.fn(async (options: { articles: readonly NewsArticle[]; pointRange?: { min: number; max: number } }) => {
      captured.push({ articles: options.articles, pointRange: options.pointRange });
      return null;
    }),
  };
});

const { handleMarketNewsSummaryRequest } = await import('./market-summary-route');

const NOW = new Date('2026-12-24T12:00:00.000Z');

function macro(id: string, hoursAgo: number): NewsArticle {
  return {
    id,
    title: `Federal Reserve rate decision moves global markets ${id}`,
    source: 'Example Wire',
    publishedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(),
    url: `https://publisher.com/${id}`,
    imageUrl: null,
    summary: 'Inflation data leaves the S&P 500 and treasury yields waiting on the FOMC.',
    symbols: [],
  };
}

function provider(articles: NewsArticle[]): NewsProvider {
  const result = { data: { articles, nextCursor: null }, status: 'live' as const, asOf: NOW.toISOString() };
  return { id: 'newsapi', getMarketNews: async () => result, getSymbolNews: async () => result };
}

describe('the Home summary only reads the last 48 hours', () => {
  it('drops older stories before the model is asked, and asks for 2–3 points', async () => {
    captured.length = 0;
    await handleMarketNewsSummaryRequest({
      getProvider: () => provider([macro('fresh', 2), macro('edge', 47), macro('stale', 49), macro('old', 24 * 7)]),
      getCache: () => null,
      geminiApiKey: 'test',
      now: () => NOW,
    });
    expect(captured).toHaveLength(1);
    expect(captured[0].articles.map((article) => article.id)).toEqual(['fresh', 'edge']);
    expect(captured[0].pointRange).toEqual({ min: 2, max: 3 });
  });
});
