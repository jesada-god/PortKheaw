// @vitest-environment jsdom

/** Behaviour contract for the Stock Detail News tab, exercised through the real component. */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsArticle } from '@/src/lib/news/types';
import { NEWS_REFRESH_MS } from './news-policy';
import { NewsTab } from './NewsTab';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function buildArticles(count: number): NewsArticle[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `article-${index}`, title: `Headline ${index}`, source: 'Example Wire',
    publishedAt: new Date(Date.UTC(2026, 7, 23, 12 - index)).toISOString(),
    url: `https://publisher.com/story-${index}`, imageUrl: null, symbols: [],
    ...(index === 0 ? { titleTh: 'พาดหัวไทย', oneLiner: 'ใจความเดียว', impact: 'positive' as const } : {}),
  }));
}

let fetchMock: ReturnType<typeof vi.fn>;
function mockFetch(payload: unknown) {
  fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
}

let container: HTMLDivElement;
let root: Root;
const onToggleWatch = vi.fn();
async function mount(watched = false) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(<NewsTab symbol="AAA" watched={watched} onToggleWatch={onToggleWatch} />); });
  // Mount, then the deferred fetch, then the payload.
  for (let flush = 0; flush < 3; flush += 1) await act(async () => { await Promise.resolve(); });
}
const links = () => [...container.querySelectorAll('a')];
const button = (label: string) => [...container.querySelectorAll('button')].find((element) => element.textContent?.includes(label));

beforeEach(() => { onToggleWatch.mockReset(); });
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('NewsTab', () => {
  it('shows five stories, then ten, without asking again', async () => {
    mockFetch({ symbol: 'AAA', news: buildArticles(10), error: null });
    await mount();
    expect(links()).toHaveLength(5);
    await act(async () => { button('ดูเพิ่มเติม')!.click(); });
    expect(links()).toHaveLength(10);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens a summarised story here and any other at the publisher', async () => {
    mockFetch({ symbol: 'AAA', news: buildArticles(2), error: null });
    await mount();
    expect(links().map((link) => link.getAttribute('href'))).toEqual(['/news/article-0', 'https://publisher.com/story-1']);
    expect(links()[0]!.textContent).toContain('พาดหัวไทยใจความเดียวผลกระทบ: บวก');
  });

  it('offers the Watchlist when the ticker has no stories', async () => {
    mockFetch({ symbol: 'AAA', news: [], error: null });
    await mount();
    expect(container.textContent).toContain('ยังไม่มีข่าวของหุ้นนี้');
    await act(async () => { button('เพิ่มในรายการติดตาม')!.click(); });
    expect(onToggleWatch).toHaveBeenCalledTimes(1);
  });

  it('says so when it is already followed', async () => {
    mockFetch({ symbol: 'AAA', news: [], error: null });
    await mount(true);
    expect(button('อยู่ในรายการติดตามแล้ว')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('reads again every five minutes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    mockFetch({ symbol: 'AAA', news: buildArticles(1), error: null });
    await mount();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(NEWS_REFRESH_MS); });
    expect(NEWS_REFRESH_MS).toBe(300_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a news failure with a retry instead of an empty tab', async () => {
    mockFetch({ symbol: 'AAA', news: [], error: { code: 'NEWS_UNAVAILABLE', message: 'x', retryable: true } });
    await mount();
    expect(button('ลองใหม่')).toBeDefined();
    expect(container.textContent).not.toContain('ยังไม่มีข่าวของหุ้นนี้');
  });
});
