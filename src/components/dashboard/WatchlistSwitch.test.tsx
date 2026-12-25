// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OverviewDashboardData } from '@/src/lib/overview/types';

const choose = vi.hoisted(() => vi.fn());
vi.mock('@/app/watchlist/actions', () => ({ chooseOverviewWatchlistAction: choose }));
vi.mock('@/src/components/layout/Header', () => ({ default: () => <header /> }));
vi.mock('@/src/components/news/NewsFeed', () => ({ NewsFeed: () => <div /> }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const { DashboardClient } = await import('./DashboardClient');
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const data = (selectedId: string) => ({
  generatedAt: '2026-12-10T14:00:00.000Z',
  serviceStatus: { level: 'ready', label: '', checkedAt: '', affected: [] },
  portfolio: { authenticated: true, summary: null, baseCurrency: 'USD', session: null, coverage: null, portfolios: [] },
  usdThbRate: null, marketBoard: null, industries: [], watchlist: [], breadth: null,
  watchlistPreview: {
    lists: [{ id: 'a', name: 'Main', createdAt: '', itemCount: 0 }, { id: 'b', name: 'Space', createdAt: '', itemCount: 0 }],
    selectedId, hasMore: false,
  },
  industryData: { state: 'ready' },
  newsContext: { portfolioSymbols: [], watchlistSymbols: [], industryNames: [] },
  marketEvents: null, limitations: [],
}) as unknown as OverviewDashboardData;

let container: HTMLDivElement;
let root: Root;
let answer: { resolve: (value: unknown) => void; reject: (error: Error) => void };
const pressed = () => [...container.querySelectorAll('[data-testid^="overview-watchlist-"][aria-pressed="true"]')].map((node) => node.textContent);
const tap = (id: string) => act(async () => (container.querySelector(`[data-testid="overview-watchlist-${id}"]`) as HTMLElement).click());

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  choose.mockReset().mockImplementation(() => new Promise((resolve, reject) => { answer = { resolve, reject }; }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<DashboardClient data={data('a')} />));
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it('lights the tapped list before its prices arrive, and keeps it when they do', async () => {
  expect(pressed()).toEqual(['Main']);
  await tap('b');
  expect(choose).toHaveBeenCalledWith('b');
  expect(pressed()).toEqual(['Space']);
  await act(async () => { root.render(<DashboardClient data={data('b')} />); answer.resolve({ ok: true }); });
  expect(pressed()).toEqual(['Space']);
});

it.each(['refused', 'offline'])('returns to the list still on screen when the save is %s', async (how) => {
  await tap('b');
  await act(async () => { if (how === 'offline') answer.reject(new Error('offline')); else answer.resolve({ ok: false }); });
  expect(pressed()).toEqual(['Main']);
});
