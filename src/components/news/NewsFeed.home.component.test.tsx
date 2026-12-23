// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsArticle } from '@/src/lib/news/types';
import type { NewsSummary } from '@/src/lib/news/summary-types';
import { NewsFeed } from './NewsFeed';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date('2026-12-24T12:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

function article(id: string, hours: number, symbols: string[] = []): NewsArticle {
  return { id, title: `Headline ${id}`, source: 'Wire', publishedAt: hoursAgo(hours), url: `https://publisher.com/${id}`, imageUrl: null, symbols };
}

let fetchMock: ReturnType<typeof vi.fn>;
function mockFetch(articles: NewsArticle[], summary: { summary: NewsSummary; stale: boolean } | null = null) {
  fetchMock = vi.fn(async (url: string) => {
    if (url.startsWith('/api/news/market-summary')) {
      return new Response(JSON.stringify({ summary, error: null, asOf: null }), { status: 200 });
    }
    return new Response(JSON.stringify({
      data: { articles, nextCursor: null },
      error: null,
      meta: { timestamp: NOW.toISOString(), asOf: NOW.toISOString(), status: 'live' },
    }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
}

let container: HTMLDivElement;
let root: Root;
async function mount(element: React.ReactElement) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(element); });
  for (let flush = 0; flush < 4; flush += 1) await act(async () => { await Promise.resolve(); });
}

/*
  The feed keeps a five-minute module cache keyed by URL, and the clock is
  frozen, so each test starts six minutes after the last to miss it.
*/
let run = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  run += 1;
  vi.setSystemTime(new Date(NOW.getTime() + run * 6 * 60_000));
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const titlesIn = (scope: ParentNode) =>
  [...scope.querySelectorAll('[data-testid="news-home-list"] li a')].map((link) => link.textContent ?? '');

function summaryCiting(urls: string[], hours = 3): { summary: NewsSummary; stale: boolean } {
  return {
    stale: false,
    summary: {
      overview: 'Fed คงดอกเบี้ย',
      points: urls.map((_, index) => ({ text: `ข้อ ${index + 1}`, sourceIndex: index })),
      sources: urls.map((url, index) => ({ title: `S${index}`, source: 'Wire', url, publishedAt: hoursAgo(hours) })),
      generatedAt: hoursAgo(2),
    },
  };
}

describe('the Home news feed', () => {
  it('lists the last two weeks, holdings first, and nothing older', async () => {
    mockFetch([article('market', 1), article('holding', 5, ['ASTS']), article('older', 60), article('ancient', 24 * 15)]);
    await mount(<NewsFeed home withScopeFilter portfolioSymbols={['ASTS']} watchlistSymbols={[]} />);
    const titles = titlesIn(container);
    expect(titles[0]).toContain('Headline holding');
    expect(titles.join(' ')).toContain('Headline market');
    expect(titles.join(' ')).toContain('Headline older');
    expect(titles.join(' ')).not.toContain('Headline ancient');
    expect(container.querySelector('[data-testid="news-home-no-fresh"]')).toBeNull();
  });

  it('shows five, then ten behind ดูเพิ่มเติม', async () => {
    mockFetch(Array.from({ length: 13 }, (_, index) => article(`s${index}`, index + 1)));
    await mount(<NewsFeed home marketWide />);
    expect(titlesIn(container)).toHaveLength(5);
    const more = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('ดูเพิ่มเติม'))!;
    await act(async () => { more.click(); });
    expect(titlesIn(container)).toHaveLength(10);
    expect(more.getAttribute('aria-expanded')).toBe('true');
  });

  it('takes the stories the summary cites out before counting the five', async () => {
    const articles = Array.from({ length: 12 }, (_, index) => article(`s${index}`, index + 1));
    mockFetch(articles, summaryCiting([articles[0]!.url, articles[1]!.url]));
    await mount(<NewsFeed home marketWide />);
    expect(container.querySelector('[data-testid="news-ai-summary"]')).not.toBeNull();
    const titles = titlesIn(container);
    expect(titles).toHaveLength(5);
    expect(titles.join(' ')).not.toContain('Headline s0');
    expect(titles.join(' ')).not.toContain('Headline s1');
    const more = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('ดูเพิ่มเติม'))!;
    await act(async () => { more.click(); });
    expect(titlesIn(container)).toHaveLength(10);
  });

  it('says there is nothing new in 48 hours, over the older stories', async () => {
    mockFetch([article('old', 60), article('older', 90)]);
    await mount(<NewsFeed home marketWide />);
    expect(container.querySelector('[data-testid="news-home-no-fresh"]')?.textContent).toBe('ยังไม่มีข่าวใหม่ใน 48 ชั่วโมง · ข่าวล่าสุดที่มี');
    expect(titlesIn(container)).toHaveLength(2);
  });

  it('shows the empty state when two weeks have nothing', async () => {
    mockFetch([article('ancient', 24 * 15)]);
    await mount(<NewsFeed home marketWide />);
    expect(container.querySelector('[data-testid="news-home-empty"]')?.textContent).toBe('ยังไม่มีข่าวใหม่ใน 48 ชั่วโมง');
  });

  it('shows the market summary over a personal feed too, and drops one built only from stale stories', async () => {
    mockFetch([article('market', 1)], summaryCiting(['https://publisher.com/a', 'https://publisher.com/b']));
    await mount(<NewsFeed home withScopeFilter portfolioSymbols={['ASTS']} watchlistSymbols={[]} />);
    expect(container.querySelector('[data-testid="news-ai-summary"]')?.getAttribute('data-variant')).toBe('home');
    await act(async () => { root.unmount(); });
    container.remove();

    mockFetch([article('market', 1)], summaryCiting(['https://publisher.com/a', 'https://publisher.com/b'], 72));
    await mount(<NewsFeed home marketWide />);
    expect(container.querySelector('[data-testid="news-ai-summary"]')).toBeNull();
  });
});
