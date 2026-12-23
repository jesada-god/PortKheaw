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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the Home news feed', () => {
  it('lists only the last 48 hours, holdings first', async () => {
    mockFetch([article('market', 1), article('holding', 5, ['ASTS']), article('old', 60)]);
    await mount(<NewsFeed home withScopeFilter portfolioSymbols={['ASTS']} watchlistSymbols={[]} />);
    const list = container.querySelector('[data-testid="news-home-list"]')!;
    const titles = [...list.querySelectorAll('a')].map((link) => link.textContent ?? '');
    expect(titles[0]).toContain('Headline holding');
    expect(titles.join(' ')).toContain('Headline market');
    expect(titles.join(' ')).not.toContain('Headline old');
  });

  it('says so when nothing is newer than 48 hours', async () => {
    mockFetch([article('old', 60), article('older', 90)]);
    await mount(<NewsFeed home marketWide />);
    expect(container.querySelector('[data-testid="news-home-empty"]')?.textContent).toBe('ยังไม่มีข่าวใหม่ใน 48 ชั่วโมง');
  });

  it('shows the market summary over a personal feed too, and drops one built from stale stories', async () => {
    const fresh: NewsSummary = {
      overview: 'Fed คงดอกเบี้ย',
      points: [{ text: 'ข้อหนึ่ง', sourceIndex: 0 }, { text: 'ข้อสอง', sourceIndex: 1 }],
      sources: [
        { title: 'A', source: 'Wire', url: 'https://publisher.com/a', publishedAt: hoursAgo(3) },
        { title: 'B', source: 'Wire', url: 'https://publisher.com/b', publishedAt: hoursAgo(4) },
      ],
      generatedAt: hoursAgo(2),
    };
    mockFetch([article('market', 1)], { summary: fresh, stale: false });
    await mount(<NewsFeed home withScopeFilter portfolioSymbols={['ASTS']} watchlistSymbols={[]} />);
    expect(container.querySelector('[data-testid="news-ai-summary"]')?.getAttribute('data-variant')).toBe('home');
    await act(async () => { root.unmount(); });
    container.remove();

    const stale = { ...fresh, sources: [fresh.sources[0], { ...fresh.sources[1], publishedAt: hoursAgo(72) }] };
    mockFetch([article('market', 1)], { summary: stale, stale: false });
    await mount(<NewsFeed home marketWide />);
    expect(container.querySelector('[data-testid="news-ai-summary"]')).toBeNull();
  });
});
