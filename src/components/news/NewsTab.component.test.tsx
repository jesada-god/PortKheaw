// @vitest-environment jsdom

/** Behaviour contract for the Stock Detail News tab, exercised through the real component. */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsArticle } from '@/src/lib/news/types';
import { NEWS_REFRESH_MS } from './news-policy';
import { NewsTab } from './NewsTab';

const account = vi.hoisted(() => ({ authenticated: false }));
vi.mock('@/src/components/subscription/EntitlementProvider', () => ({ useEntitlement: () => account }));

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
  account.authenticated = false;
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

describe('the summary of the stories', () => {
  const brief = (headline: string, at = '2026-12-25T11:00:00.000Z') =>
    ({ headline, summary: 'รายละเอียด', overall_impact: 'mixed', story_count: 8, generated_at: at });
  const list = (extra: object) => ({ symbol: 'AAA', news: buildArticles(3), error: null, ...extra });
  const card = () => container.querySelector('[data-testid="news-brief"]');
  /** Answers the list and, one after another, the requests for a summary. */
  function answers(first: unknown, ...posts: unknown[]) {
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      new Response(JSON.stringify(init?.method === 'POST' ? posts.length > 1 ? posts.shift() : posts[0] : first), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  }
  const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => url);
  const settle = () => act(async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); });

  it('is shown as stored, without asking for another', async () => {
    account.authenticated = true;
    answers(list({ brief: brief('ใจความเดิม'), briefDue: false }));
    await mount();
    expect(card()!.textContent).toContain('ใจความเดิม');
    expect(card()!.textContent).toContain('สรุปโดย AI จาก 8 ข่าว');
    expect(posts()).toEqual([]);
  });

  it('is never asked for by a signed-out reader, who still sees the stored one', async () => {
    answers(list({ brief: brief('ใจความเดิม'), briefDue: true }));
    await mount();
    expect(card()!.textContent).toContain('ใจความเดิม');
    expect(posts()).toEqual([]);
  });

  it('is asked for once when it is due, and replaces the old one', async () => {
    account.authenticated = true;
    answers(list({ brief: brief('ใจความเดิม'), briefDue: true }), { state: 'done', brief: brief('ใจความใหม่', '2026-12-25T12:00:00.000Z') });
    await mount();
    await settle();
    expect(posts()).toEqual(['/api/news/brief/AAA']);
    expect(card()!.textContent).toContain('ใจความใหม่');
    expect(card()!.textContent).not.toContain('กำลังอัปเดต');
  });

  it('waits for another reader’s request, saying so, then shows the same summary', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    account.authenticated = true;
    answers(list({ brief: null, briefDue: true }), { state: 'writing', brief: null }, { state: 'done', brief: brief('ใจความ') });
    await mount();
    await settle();
    expect(card()).toBeNull();
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(card()!.textContent).toContain('กำลังสรุปข่าวล่าสุด');
    await act(async () => { vi.advanceTimersByTime(3_000); });
    await settle();
    expect(card()!.textContent).toContain('ใจความ');
    expect(posts()).toHaveLength(2);
  });

  it('leaves the list alone when it cannot be written', async () => {
    account.authenticated = true;
    answers(list({ brief: null, briefDue: true }), { state: 'idle', brief: null });
    await mount();
    await settle();
    expect(card()).toBeNull();
    expect(links()).toHaveLength(3);
  });
});
